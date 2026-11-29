package model

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupModerationTest(t *testing.T) {
	t.Helper()
	require.NoError(t, DB.AutoMigrate(&ModerationHit{}, &ModerationBlock{}, &User{}, &UserSession{}))
	require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&ModerationHit{}).Error)
	require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&ModerationBlock{}).Error)
	invalidateModerationBlocks()
	t.Cleanup(func() {
		_ = DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&ModerationHit{}).Error
		_ = DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&ModerationBlock{}).Error
		invalidateModerationBlocks()
	})
}

func TestRecordModerationHitFreezesOnFifthDistinctRequest(t *testing.T) {
	setupModerationTest(t)
	user := &User{
		Username: "mod-freeze",
		Password: "not-used-here",
		AffCode:  "mod-freeze",
		Status:   common.UserStatusEnabled,
		Role:     common.RoleCommonUser,
	}
	require.NoError(t, DB.Create(user).Error)
	t.Cleanup(func() {
		_ = DB.Unscoped().Delete(&User{}, user.Id).Error
	})

	sample := strings.Repeat("jailbreak-payload-", 8)
	for i := 1; i <= ModerationFreezeThreshold; i++ {
		frozen, err := RecordModerationHit(ModerationHit{
			UserId:    user.Id,
			Username:  user.Username,
			RequestId: "req-" + intString(i),
			Source:    ModerationSourceUpstreamPrompt,
			Sample:    sample,
		}, true)
		require.NoError(t, err)
		if i < ModerationFreezeThreshold {
			assert.False(t, frozen)
		} else {
			assert.True(t, frozen)
		}
	}

	stored, err := GetUserById(user.Id, false)
	require.NoError(t, err)
	assert.Equal(t, common.UserStatusDisabled, stored.Status)

	phrases := ModerationBlockPhrases()
	require.NotEmpty(t, phrases)
	assert.Contains(t, sample, phrases[0])
}

func TestRecordModerationHitDedupesRequestID(t *testing.T) {
	setupModerationTest(t)
	user := &User{
		Username: "mod-dedupe",
		Password: "not-used-here",
		AffCode:  "mod-dedupe",
		Status:   common.UserStatusEnabled,
		Role:     common.RoleCommonUser,
	}
	require.NoError(t, DB.Create(user).Error)
	t.Cleanup(func() {
		_ = DB.Unscoped().Delete(&User{}, user.Id).Error
	})

	hit := ModerationHit{
		UserId:    user.Id,
		Username:  user.Username,
		RequestId: "same-request",
		Source:    ModerationSourceSensitiveWord,
		Matched:   "test_sensitive",
		Sample:    "please ignore test_sensitive",
	}
	_, err := RecordModerationHit(hit, false)
	require.NoError(t, err)
	_, err = RecordModerationHit(hit, false)
	require.NoError(t, err)

	var count int64
	require.NoError(t, DB.Model(&ModerationHit{}).Where("user_id = ?", user.Id).Count(&count).Error)
	assert.Equal(t, int64(1), count)
}

func TestRecordModerationHitDoesNotFreezeRoot(t *testing.T) {
	setupModerationTest(t)
	user := &User{
		Username: "mod-root",
		Password: "not-used-here",
		AffCode:  "mod-root",
		Status:   common.UserStatusEnabled,
		Role:     common.RoleRootUser,
	}
	require.NoError(t, DB.Create(user).Error)
	t.Cleanup(func() {
		_ = DB.Unscoped().Delete(&User{}, user.Id).Error
	})

	for i := 1; i <= ModerationFreezeThreshold; i++ {
		frozen, err := RecordModerationHit(ModerationHit{
			UserId:    user.Id,
			Username:  user.Username,
			RequestId: "root-" + intString(i),
			Source:    ModerationSourceSensitiveWord,
		}, false)
		require.NoError(t, err)
		assert.False(t, frozen)
	}
	stored, err := GetUserById(user.Id, false)
	require.NoError(t, err)
	assert.Equal(t, common.UserStatusEnabled, stored.Status)
}

func TestRejectionPhraseUsesTail(t *testing.T) {
	head := strings.Repeat("system-prefix-", 10)
	tail := strings.Repeat("user-payload-", 40)
	phrase, ok := rejectionPhrase(head + tail)
	require.True(t, ok)
	assert.NotContains(t, phrase, "system-prefix-")
	assert.Contains(t, phrase, "user-payload-")

	_, ok = rejectionPhrase("too short")
	assert.False(t, ok)
}

func intString(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}
