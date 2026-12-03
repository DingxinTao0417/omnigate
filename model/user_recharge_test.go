package model

import (
	"fmt"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupRechargeEligibilityTest(t *testing.T) {
	t.Helper()
	require.NoError(t, DB.Exec("DROP TRIGGER IF EXISTS reject_recharge").Error)
	truncateTables(t)
	require.NoError(t, DB.AutoMigrate(&Redemption{}, &Checkin{}))
	require.NoError(t, DB.Unscoped().Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&Redemption{}).Error)
	require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&Checkin{}).Error)
}

var rechargeTestUserSequence int64

func createRechargeTestUser(t *testing.T, quota int) *User {
	t.Helper()
	username := fmt.Sprintf("recharge-%d", atomic.AddInt64(&rechargeTestUserSequence, 1))
	user := &User{
		Username:    username,
		AffCode:     username,
		Password:    "password",
		Status:      common.UserStatusEnabled,
		Group:       "default",
		Quota:       quota,
		AuthVersion: 1,
	}
	require.NoError(t, DB.Create(user).Error)
	return user
}

func TestSuccessfulRechargeSourcesPermanentlySetEligibility(t *testing.T) {
	tests := []struct {
		name     string
		recharge func(*testing.T, *User)
	}{
		{
			name: "stripe",
			recharge: func(t *testing.T, user *User) {
				topUp := &TopUp{UserId: user.Id, TradeNo: "stripe-recharge", Money: 1, Amount: 1, PaymentMethod: PaymentMethodStripe, PaymentProvider: PaymentProviderStripe, Status: common.TopUpStatusPending}
				require.NoError(t, topUp.Insert())
				require.NoError(t, Recharge(topUp.TradeNo, "cus_test", "127.0.0.1"))
			},
		},
		{
			name: "creem",
			recharge: func(t *testing.T, user *User) {
				topUp := &TopUp{UserId: user.Id, TradeNo: "creem-recharge", Money: 1, Amount: 123, PaymentMethod: PaymentMethodCreem, PaymentProvider: PaymentProviderCreem, Status: common.TopUpStatusPending}
				require.NoError(t, topUp.Insert())
				require.NoError(t, RechargeCreem(topUp.TradeNo, "", "", "127.0.0.1"))
			},
		},
		{
			name: "waffo",
			recharge: func(t *testing.T, user *User) {
				topUp := &TopUp{UserId: user.Id, TradeNo: "waffo-recharge", Money: 1, Amount: 2, PaymentMethod: PaymentMethodWaffo, PaymentProvider: PaymentProviderWaffo, Status: common.TopUpStatusPending}
				require.NoError(t, topUp.Insert())
				require.NoError(t, RechargeWaffo(topUp.TradeNo, "127.0.0.1"))
			},
		},
		{
			name: "waffo_pancake",
			recharge: func(t *testing.T, user *User) {
				topUp := &TopUp{UserId: user.Id, TradeNo: "pancake-recharge", Money: 1, Amount: 2, PaymentMethod: PaymentMethodWaffoPancake, PaymentProvider: PaymentProviderWaffoPancake, Status: common.TopUpStatusPending}
				require.NoError(t, topUp.Insert())
				require.NoError(t, RechargeWaffoPancake(topUp.TradeNo))
			},
		},
		{
			name: "admin_manual_completion",
			recharge: func(t *testing.T, user *User) {
				topUp := &TopUp{UserId: user.Id, TradeNo: "manual-recharge", Money: 1, Amount: 3, PaymentMethod: "alipay", PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
				require.NoError(t, topUp.Insert())
				require.NoError(t, ManualCompleteTopUp(topUp.TradeNo, "127.0.0.1"))
			},
		},
		{
			name: "epay",
			recharge: func(t *testing.T, user *User) {
				topUp := &TopUp{UserId: user.Id, TradeNo: "epay-recharge", Money: 1, Amount: 3, PaymentMethod: "alipay", PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
				require.NoError(t, topUp.Insert())
				completed, quota, err := CompleteEpayTopUp(topUp.TradeNo, "wxpay")
				require.NoError(t, err)
				assert.Positive(t, quota)
				assert.Equal(t, "wxpay", completed.PaymentMethod)
			},
		},
		{
			name: "redemption",
			recharge: func(t *testing.T, user *User) {
				redemption := &Redemption{Key: strings.Repeat("1", 32), Name: "recharge", Status: common.RedemptionCodeStatusEnabled, Quota: 77}
				require.NoError(t, redemption.Insert())
				quota, err := Redeem(redemption.Key, user.Id)
				require.NoError(t, err)
				assert.Equal(t, 77, quota)
			},
		},
		{
			name: "external_subscription",
			recharge: func(t *testing.T, user *User) {
				plan := &SubscriptionPlan{Title: "Paid plan", DurationUnit: SubscriptionDurationMonth, DurationValue: 1, TotalAmount: 100, Enabled: true}
				require.NoError(t, DB.Create(plan).Error)
				InvalidateSubscriptionPlanCache(plan.Id)
				order := &SubscriptionOrder{UserId: user.Id, PlanId: plan.Id, TradeNo: "paid-subscription", Money: 1, PaymentMethod: "card", PaymentProvider: PaymentProviderStripe, Status: common.TopUpStatusPending}
				require.NoError(t, order.Insert())
				require.NoError(t, CompleteSubscriptionOrder(order.TradeNo, "{}", PaymentProviderStripe, ""))
			},
		},
		{
			name: "admin_quota_grant",
			recharge: func(t *testing.T, user *User) {
				require.NoError(t, AddUserQuotaAndMarkRecharged(user.Id, 50))
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			setupRechargeEligibilityTest(t)
			user := createRechargeTestUser(t, 100)
			tt.recharge(t, user)

			var updated User
			require.NoError(t, DB.First(&updated, user.Id).Error)
			assert.True(t, updated.HasRecharged)
			assert.GreaterOrEqual(t, updated.Quota, 100)
		})
	}
}

func TestRechargeEligibilitySurvivesStaleUserUpdatesAndQuotaReductions(t *testing.T) {
	setupRechargeEligibilityTest(t)
	user := createRechargeTestUser(t, 100)
	staleUser, err := GetUserById(user.Id, true)
	require.NoError(t, err)
	require.NoError(t, AddUserQuotaAndMarkRecharged(user.Id, 50))

	staleUser.DisplayName = "updated"
	require.NoError(t, staleUser.Update(false))
	require.NoError(t, DecreaseUserQuota(user.Id, 25, true))
	require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Update("quota", 0).Error)

	var updated User
	require.NoError(t, DB.First(&updated, user.Id).Error)
	assert.True(t, updated.HasRecharged)
	assert.Zero(t, updated.Quota)
	assert.Equal(t, "updated", updated.DisplayName)
}

func TestCompleteEpayTopUpRollsBackOrderQuotaAndEligibilityTogether(t *testing.T) {
	setupRechargeEligibilityTest(t)
	user := createRechargeTestUser(t, 100)
	topUp := &TopUp{UserId: user.Id, TradeNo: "epay-rollback", Money: 1, Amount: 3, PaymentMethod: "alipay", PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending}
	require.NoError(t, topUp.Insert())
	require.NoError(t, DB.Exec(fmt.Sprintf(`CREATE TRIGGER reject_recharge BEFORE UPDATE OF has_recharged ON users WHEN NEW.id = %d BEGIN SELECT RAISE(ABORT, 'forced recharge failure'); END`, user.Id)).Error)

	_, _, err := CompleteEpayTopUp(topUp.TradeNo, "alipay")
	require.Error(t, err)

	var storedTopUp TopUp
	require.NoError(t, DB.First(&storedTopUp, topUp.Id).Error)
	assert.Equal(t, common.TopUpStatusPending, storedTopUp.Status)
	var updated User
	require.NoError(t, DB.First(&updated, user.Id).Error)
	assert.Equal(t, 100, updated.Quota)
	assert.False(t, updated.HasRecharged)
}

func TestUserCheckinRequiresRechargeWithoutSideEffects(t *testing.T) {
	setupRechargeEligibilityTest(t)
	previousSetting := *operation_setting.GetCheckinSetting()
	operation_setting.GetCheckinSetting().Enabled = true
	operation_setting.GetCheckinSetting().MinQuota = 50
	operation_setting.GetCheckinSetting().MaxQuota = 50
	t.Cleanup(func() { *operation_setting.GetCheckinSetting() = previousSetting })
	user := createRechargeTestUser(t, 100)

	checkin, err := UserCheckin(user.Id)
	require.ErrorIs(t, err, ErrCheckinRechargeRequired)
	assert.Nil(t, checkin)
	var count int64
	require.NoError(t, DB.Model(&Checkin{}).Where("user_id = ?", user.Id).Count(&count).Error)
	assert.Zero(t, count)
	var updated User
	require.NoError(t, DB.First(&updated, user.Id).Error)
	assert.Equal(t, 100, updated.Quota)
	assert.False(t, updated.HasRecharged)

	require.NoError(t, AddUserQuotaAndMarkRecharged(user.Id, 10))
	checkin, err = UserCheckin(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 50, checkin.QuotaAwarded)
	require.NoError(t, DB.First(&updated, user.Id).Error)
	assert.Equal(t, 160, updated.Quota)
	assert.True(t, updated.HasRecharged)
}

func TestRechargeEligibilityBackfillIncludesSoftDeletedRedemptionsAndSeparateLogDB(t *testing.T) {
	setupRechargeEligibilityTest(t)
	paid := createRechargeTestUser(t, 0)
	balance := createRechargeTestUser(t, 0)
	pending := createRechargeTestUser(t, 0)
	legacy := createRechargeTestUser(t, 0)
	redeemed := createRechargeTestUser(t, 0)
	unused := createRechargeTestUser(t, 0)
	audited := createRechargeTestUser(t, 0)
	unrelated := createRechargeTestUser(t, 0)

	require.NoError(t, DB.Create(&TopUp{UserId: paid.Id, TradeNo: "paid", Status: common.TopUpStatusSuccess, PaymentProvider: PaymentProviderEpay}).Error)
	require.NoError(t, DB.Create(&TopUp{UserId: balance.Id, TradeNo: "balance", Status: common.TopUpStatusSuccess, PaymentProvider: PaymentProviderBalance}).Error)
	require.NoError(t, DB.Create(&TopUp{UserId: pending.Id, TradeNo: "pending", Status: common.TopUpStatusPending, PaymentProvider: PaymentProviderEpay}).Error)
	require.NoError(t, DB.Create(&TopUp{UserId: legacy.Id, TradeNo: "legacy", Status: common.TopUpStatusSuccess}).Error)
	redemption := &Redemption{Key: strings.Repeat("2", 32), Name: "used", Status: common.RedemptionCodeStatusUsed, UsedUserId: redeemed.Id}
	require.NoError(t, redemption.Insert())
	require.NoError(t, DB.Delete(redemption).Error)
	require.NoError(t, DB.Create(&Redemption{Key: strings.Repeat("3", 32), Name: "unused", Status: common.RedemptionCodeStatusEnabled}).Error)

	previousLogDB := LOG_DB
	logDB, err := gorm.Open(sqlite.Open("file:recharge_backfill_logs?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	LOG_DB = logDB
	require.NoError(t, logDB.AutoMigrate(&Log{}))
	t.Cleanup(func() {
		LOG_DB = previousLogDB
		sqlDB, err := logDB.DB()
		if err == nil {
			_ = sqlDB.Close()
		}
	})
	require.NoError(t, logDB.Create(&Log{Type: LogTypeManage, Other: common.MapToJsonStr(map[string]interface{}{
		"op": map[string]interface{}{"action": "user.quota_add", "params": map[string]interface{}{"target_user_id": audited.Id}},
	})}).Error)
	require.NoError(t, logDB.Create(&Log{Type: LogTypeManage, Other: `{"op":{"action":"user.quota_add","params":`}).Error)
	require.NoError(t, logDB.Create(&Log{Type: LogTypeManage, Other: common.MapToJsonStr(map[string]interface{}{
		"op": map[string]interface{}{"action": "user.quota_override", "params": map[string]interface{}{"target_user_id": unrelated.Id}},
	})}).Error)

	require.NoError(t, backfillUserRechargeEligibleUsers())
	require.NoError(t, backfillUserRechargeEligibilityFromManageLogs())
	require.NoError(t, backfillUserRechargeEligibleUsers())
	require.NoError(t, backfillUserRechargeEligibilityFromManageLogs())

	for _, userID := range []int{paid.Id, legacy.Id, redeemed.Id, audited.Id} {
		var updated User
		require.NoError(t, DB.First(&updated, userID).Error)
		assert.True(t, updated.HasRecharged, "user %d should be eligible", userID)
	}
	for _, userID := range []int{balance.Id, pending.Id, unused.Id, unrelated.Id} {
		var updated User
		require.NoError(t, DB.First(&updated, userID).Error)
		assert.False(t, updated.HasRecharged, "user %d should not be eligible", userID)
	}
}
