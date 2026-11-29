package controller

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

func GetModerationHits(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	hits, total, err := model.ListModerationHits(pageInfo.GetStartIdx(), pageInfo.PageSize, c.Query("keyword"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(hits)
	common.ApiSuccess(c, pageInfo)
}
