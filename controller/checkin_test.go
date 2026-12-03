package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupCheckinControllerTest(t *testing.T, hasRecharged bool) model.User {
	t.Helper()
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Checkin{}))
	previousSetting := *operation_setting.GetCheckinSetting()
	operation_setting.GetCheckinSetting().Enabled = true
	operation_setting.GetCheckinSetting().MinQuota = 50
	operation_setting.GetCheckinSetting().MaxQuota = 50
	t.Cleanup(func() { *operation_setting.GetCheckinSetting() = previousSetting })
	user := model.User{
		Username: "checkin-user", Password: "password", Role: common.RoleCommonUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1,
		Quota: 100, HasRecharged: hasRecharged,
	}
	require.NoError(t, db.Create(&user).Error)
	return user
}

func performCheckinRequest(t *testing.T, userID int, handler gin.HandlerFunc) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/checkin", nil)
	c.Set("id", userID)
	handler(c)
	return recorder
}

func TestGetCheckinStatusReportsEligibilityWithoutRequiringRecharge(t *testing.T) {
	for _, hasRecharged := range []bool{false, true} {
		t.Run(map[bool]string{false: "ineligible", true: "eligible"}[hasRecharged], func(t *testing.T) {
			user := setupCheckinControllerTest(t, hasRecharged)
			recorder := performCheckinRequest(t, user.Id, GetCheckinStatus)
			assert.Equal(t, http.StatusOK, recorder.Code)
			var response struct {
				Success bool `json:"success"`
				Data    struct {
					Eligible bool                   `json:"eligible"`
					Stats    map[string]interface{} `json:"stats"`
				} `json:"data"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
			assert.True(t, response.Success)
			assert.Equal(t, hasRecharged, response.Data.Eligible)
			if hasRecharged {
				assert.Contains(t, response.Data.Stats, "total_checkins")
			} else {
				assert.Empty(t, response.Data.Stats)
			}
		})
	}
}

func TestDoCheckinWithoutRechargeReturnsReasonAndNoReward(t *testing.T) {
	user := setupCheckinControllerTest(t, false)
	recorder := performCheckinRequest(t, user.Id, DoCheckin)
	assert.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success bool   `json:"success"`
		Reason  string `json:"reason"`
		Message string `json:"message"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	assert.False(t, response.Success)
	assert.Equal(t, "recharge_required", response.Reason)
	assert.NotEmpty(t, response.Message)

	var updated model.User
	require.NoError(t, model.DB.First(&updated, user.Id).Error)
	assert.Equal(t, 100, updated.Quota)
	assert.False(t, updated.HasRecharged)
	var count int64
	require.NoError(t, model.DB.Model(&model.Checkin{}).Where("user_id = ?", user.Id).Count(&count).Error)
	assert.Zero(t, count)
}
