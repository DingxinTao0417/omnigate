package model

import (
	"errors"
	"fmt"

	"github.com/QuantumNous/new-api/common"
)

const userRechargeBackfillBatchSize = 500

func markUsersRecharged(userIDs []int) error {
	if len(userIDs) == 0 {
		return nil
	}
	uniqueIDs := make([]int, 0, len(userIDs))
	seen := make(map[int]struct{}, len(userIDs))
	for _, userID := range userIDs {
		if userID <= 0 {
			continue
		}
		if _, ok := seen[userID]; ok {
			continue
		}
		seen[userID] = struct{}{}
		uniqueIDs = append(uniqueIDs, userID)
	}
	if len(uniqueIDs) == 0 {
		return nil
	}
	return DB.Model(&User{}).Where("id IN ?", uniqueIDs).Update("has_recharged", true).Error
}

func backfillUserRechargeEligibilityFromTopUps() error {
	var lastID int
	for {
		var topUps []TopUp
		if err := DB.Select("id", "user_id").
			Where("id > ? AND status = ? AND (payment_provider <> ? OR payment_provider IS NULL)", lastID, common.TopUpStatusSuccess, PaymentProviderBalance).
			Order("id ASC").Limit(userRechargeBackfillBatchSize).Find(&topUps).Error; err != nil {
			return fmt.Errorf("backfill recharge eligibility from topups: %w", err)
		}
		if len(topUps) == 0 {
			return nil
		}
		userIDs := make([]int, 0, len(topUps))
		for _, topUp := range topUps {
			userIDs = append(userIDs, topUp.UserId)
			lastID = topUp.Id
		}
		if err := markUsersRecharged(userIDs); err != nil {
			return fmt.Errorf("backfill recharge eligibility from topups: %w", err)
		}
	}
}

func backfillUserRechargeEligibilityFromRedemptions() error {
	var lastID int
	for {
		var redemptions []Redemption
		if err := DB.Unscoped().Select("id", "used_user_id").
			Where("id > ? AND status = ?", lastID, common.RedemptionCodeStatusUsed).
			Order("id ASC").Limit(userRechargeBackfillBatchSize).Find(&redemptions).Error; err != nil {
			return fmt.Errorf("backfill recharge eligibility from redemptions: %w", err)
		}
		if len(redemptions) == 0 {
			return nil
		}
		userIDs := make([]int, 0, len(redemptions))
		for _, redemption := range redemptions {
			userIDs = append(userIDs, redemption.UsedUserId)
			lastID = redemption.Id
		}
		if err := markUsersRecharged(userIDs); err != nil {
			return fmt.Errorf("backfill recharge eligibility from redemptions: %w", err)
		}
	}
}

// backfillUserRechargeEligibleUsers is idempotent and only ever sets the flag.
func backfillUserRechargeEligibleUsers() error {
	if err := backfillUserRechargeEligibilityFromTopUps(); err != nil {
		return err
	}
	return backfillUserRechargeEligibilityFromRedemptions()
}

func backfillUserRechargeEligibilityFromManageLogs() error {
	if LOG_DB == nil {
		return errors.New("log database is not initialized")
	}
	for offset := 0; ; offset += userRechargeBackfillBatchSize {
		var logs []Log
		if err := LOG_DB.Select("id", "other").
			Where("type = ? AND other LIKE ?", LogTypeManage, "%user.quota_add%").
			Order("created_at ASC, request_id ASC, id ASC").
			Limit(userRechargeBackfillBatchSize).Offset(offset).Find(&logs).Error; err != nil {
			return fmt.Errorf("backfill recharge eligibility from manage logs: %w", err)
		}
		if len(logs) == 0 {
			return nil
		}
		userIDs := make([]int, 0, len(logs))
		for _, log := range logs {
			var other struct {
				Op struct {
					Action string `json:"action"`
					Params struct {
						TargetUserID int `json:"target_user_id"`
					} `json:"params"`
				} `json:"op"`
			}
			if err := common.Unmarshal([]byte(log.Other), &other); err != nil {
				continue
			}
			if other.Op.Action == "user.quota_add" && other.Op.Params.TargetUserID > 0 {
				userIDs = append(userIDs, other.Op.Params.TargetUserID)
			}
		}
		if err := markUsersRecharged(userIDs); err != nil {
			return fmt.Errorf("backfill recharge eligibility from manage logs: %w", err)
		}
		if len(logs) < userRechargeBackfillBatchSize {
			return nil
		}
	}
}
