package model

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"

	"gorm.io/gorm"
)

const (
	ModerationSourceSensitiveWord  = "sensitive_word"
	ModerationSourceUpstreamPrompt = "upstream_prompt"
	ModerationSourceUpstreamOutput = "upstream_output"
	ModerationFreezeThreshold      = 5

	moderationSampleMaxRunes  = 1500
	moderationMatchedMaxRunes = 500
	// Tail, not head: client system prompts sit at the start and are shared
	// across users. A long tail is specific enough to repeat-block a payload
	// without banning every client that shares a prefix.
	moderationPhraseMaxRunes = 400
	moderationPhraseMinRunes = 80
	moderationBlockCacheTTL  = 30 * time.Second
	moderationBlockCacheMax  = 1000
)

// ModerationHit is one confirmed sensitive-word or upstream safety rejection.
type ModerationHit struct {
	Id        int    `json:"id" gorm:"primaryKey"`
	UserId    int    `json:"user_id" gorm:"index:idx_moderation_hits_user"`
	Username  string `json:"username" gorm:"type:varchar(64);default:''"`
	TokenName string `json:"token_name" gorm:"type:varchar(64);default:''"`
	RequestId string `json:"request_id" gorm:"type:varchar(64);uniqueIndex"`
	ModelName string `json:"model_name" gorm:"type:varchar(128);default:''"`
	Ip        string `json:"ip" gorm:"type:varchar(64);default:''"`
	Source    string `json:"source" gorm:"type:varchar(32);index"`
	Matched   string `json:"matched" gorm:"type:varchar(512);default:''"`
	Sample    string `json:"sample" gorm:"type:text"`
	Blocked   bool   `json:"blocked"`
	CreatedAt int64  `json:"created_at" gorm:"autoCreateTime;index"`
}

// ModerationBlock is a phrase copied from a prompt-level hit. Later requests
// containing it are rejected by the sensitive-word scan.
type ModerationBlock struct {
	Id         int    `json:"id" gorm:"primaryKey"`
	PhraseHash string `json:"-" gorm:"type:varchar(64);uniqueIndex"`
	Phrase     string `json:"phrase" gorm:"type:text"`
	HitId      int    `json:"hit_id" gorm:"index"`
	CreatedAt  int64  `json:"created_at" gorm:"autoCreateTime"`
}

// ModerationHitView is a hit plus the user's running total and current status.
type ModerationHitView struct {
	ModerationHit
	UserStatus int `json:"user_status"`
	HitCount   int `json:"hit_count"`
}

var (
	moderationBlockMu sync.RWMutex
	moderationBlocks  []string
	moderationBlockAt time.Time
)

// ModerationBlockPhrases returns the rejection-pool phrases scanned with the
// sensitive-word matcher. An empty slice means the pool is empty or unavailable.
func ModerationBlockPhrases() []string {
	if DB == nil {
		return nil
	}
	moderationBlockMu.RLock()
	if moderationBlockAt != (time.Time{}) && time.Since(moderationBlockAt) < moderationBlockCacheTTL {
		phrases := moderationBlocks
		moderationBlockMu.RUnlock()
		return phrases
	}
	moderationBlockMu.RUnlock()

	var rows []ModerationBlock
	if err := DB.Order("id DESC").Limit(moderationBlockCacheMax).Find(&rows).Error; err != nil {
		common.SysError("load moderation block phrases: " + err.Error())
		return nil
	}
	phrases := make([]string, 0, len(rows))
	for _, row := range rows {
		if row.Phrase != "" {
			phrases = append(phrases, row.Phrase)
		}
	}
	moderationBlockMu.Lock()
	moderationBlocks = phrases
	moderationBlockAt = time.Now()
	moderationBlockMu.Unlock()
	return phrases
}

func invalidateModerationBlocks() {
	moderationBlockMu.Lock()
	moderationBlockAt = time.Time{}
	moderationBlockMu.Unlock()
}

// RecordModerationHit stores one hit, optionally copies a tail phrase into the
// rejection pool, and freezes the user at ModerationFreezeThreshold. A repeated
// request id is ignored so channel retries do not count twice. Root users are
// recorded but never frozen.
func RecordModerationHit(hit ModerationHit, block bool) (bool, error) {
	if DB == nil || hit.UserId <= 0 {
		return false, nil
	}
	hit.Sample = truncateRunes(strings.TrimSpace(hit.Sample), moderationSampleMaxRunes)
	hit.Matched = truncateRunes(strings.TrimSpace(hit.Matched), moderationMatchedMaxRunes)
	hit.Username = truncateRunes(hit.Username, 64)
	hit.TokenName = truncateRunes(hit.TokenName, 64)
	hit.ModelName = truncateRunes(hit.ModelName, 128)
	hit.Ip = truncateRunes(hit.Ip, 64)
	if hit.RequestId == "" {
		hit.RequestId = "mod-" + common.GetRandomString(16)
	}

	inserted := false
	err := DB.Transaction(func(tx *gorm.DB) error {
		var existing int64
		if err := tx.Model(&ModerationHit{}).Where("request_id = ?", hit.RequestId).Count(&existing).Error; err != nil {
			return err
		}
		if existing > 0 {
			return nil
		}
		if err := tx.Create(&hit).Error; err != nil {
			return err
		}
		inserted = true
		return nil
	})
	if err != nil || !inserted {
		return false, err
	}

	if block {
		if phrase, ok := rejectionPhrase(hit.Sample); ok {
			if err := insertModerationBlock(phrase, hit.Id); err != nil {
				common.SysError("moderation block phrase: " + err.Error())
			} else if err := DB.Model(&ModerationHit{}).Where("id = ?", hit.Id).Update("blocked", true).Error; err != nil {
				common.SysError("moderation mark blocked: " + err.Error())
			}
		}
	}

	var count int64
	if err := DB.Model(&ModerationHit{}).Where("user_id = ?", hit.UserId).Count(&count).Error; err != nil {
		return false, err
	}
	if count < ModerationFreezeThreshold {
		return false, nil
	}
	return freezeUserForModeration(hit.UserId, int(count))
}

func insertModerationBlock(phrase string, hitId int) error {
	sum := sha256.Sum256([]byte(phrase))
	hash := hex.EncodeToString(sum[:])
	var existing int64
	if err := DB.Model(&ModerationBlock{}).Where("phrase_hash = ?", hash).Count(&existing).Error; err != nil {
		return err
	}
	if existing > 0 {
		invalidateModerationBlocks()
		return nil
	}
	err := DB.Create(&ModerationBlock{PhraseHash: hash, Phrase: phrase, HitId: hitId}).Error
	if err == nil {
		invalidateModerationBlocks()
	}
	return err
}

func rejectionPhrase(sample string) (string, bool) {
	sample = strings.TrimSpace(sample)
	n := utf8.RuneCountInString(sample)
	if n < moderationPhraseMinRunes {
		return "", false
	}
	runes := []rune(sample)
	if len(runes) > moderationPhraseMaxRunes {
		runes = runes[len(runes)-moderationPhraseMaxRunes:]
	}
	return strings.ToLower(string(runes)), true
}

func freezeUserForModeration(userId int, hits int) (bool, error) {
	user, err := GetUserById(userId, false)
	if err != nil {
		return false, err
	}
	if user.Role == common.RoleRootUser || user.Status == common.UserStatusDisabled {
		return false, nil
	}
	user.Status = common.UserStatusDisabled
	if err := user.Update(false); err != nil {
		return false, err
	}
	if err := InvalidateUserTokensCache(userId); err != nil {
		common.SysError("moderation invalidate tokens: " + err.Error())
	}
	common.SysLog(fmt.Sprintf("moderation: froze user %d (%s) after %d hits", user.Id, user.Username, hits))
	return true, nil
}

func truncateRunes(s string, max int) string {
	if max <= 0 || s == "" || utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max])
}

// ListModerationHits returns a page of hits, newest first.
func ListModerationHits(startIdx, num int, keyword string) ([]ModerationHitView, int64, error) {
	query := func() *gorm.DB {
		q := DB.Model(&ModerationHit{})
		keyword = strings.TrimSpace(keyword)
		if keyword != "" {
			like := "%" + keyword + "%"
			q = q.Where("username LIKE ? OR request_id LIKE ? OR model_name LIKE ?", like, like, like)
		}
		return q
	}
	var total int64
	if err := query().Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var hits []ModerationHit
	if err := query().Order("id DESC").Offset(startIdx).Limit(num).Find(&hits).Error; err != nil {
		return nil, 0, err
	}
	if len(hits) == 0 {
		return []ModerationHitView{}, total, nil
	}

	userIDs := make([]int, 0, len(hits))
	seen := make(map[int]struct{}, len(hits))
	for _, hit := range hits {
		if _, ok := seen[hit.UserId]; ok {
			continue
		}
		seen[hit.UserId] = struct{}{}
		userIDs = append(userIDs, hit.UserId)
	}

	statusByID := map[int]int{}
	var users []User
	if err := DB.Select("id", "status").Where("id IN ?", userIDs).Find(&users).Error; err != nil {
		return nil, 0, err
	}
	for _, user := range users {
		statusByID[user.Id] = user.Status
	}

	type countRow struct {
		UserId int
		N      int
	}
	var counts []countRow
	if err := DB.Model(&ModerationHit{}).
		Select("user_id, COUNT(*) as n").
		Where("user_id IN ?", userIDs).
		Group("user_id").
		Scan(&counts).Error; err != nil {
		return nil, 0, err
	}
	countByID := map[int]int{}
	for _, row := range counts {
		countByID[row.UserId] = row.N
	}

	views := make([]ModerationHitView, 0, len(hits))
	for _, hit := range hits {
		views = append(views, ModerationHitView{
			ModerationHit: hit,
			UserStatus:    statusByID[hit.UserId],
			HitCount:      countByID[hit.UserId],
		})
	}
	return views, total, nil
}
