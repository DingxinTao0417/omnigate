package service

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/types"

	"github.com/gin-gonic/gin"
)

// promptSafetyMarkers are upstream error fragments that mean the prompt itself
// was rejected. Output-only filters are listed separately and are not copied
// into the rejection pool.
var promptSafetyMarkers = []string{
	"content_policy_violation",
	"responsibleaipolicyviolation",
	"safety_check_type",
	"content violates usage guidelines",
	"prohibited_content",
	"prompt_blocked",
	"blocked by safety",
	"gemini_block_reason=",
}

var outputSafetyMarkers = []string{
	"content_filter",
	"content filtering policy",
	"claude_stop_reason=refusal",
	"openai_finish_reason=content_filter",
}

// StashModerationSample keeps a truncated prompt excerpt for later hit records.
func StashModerationSample(c *gin.Context, sample string) {
	if c == nil {
		return
	}
	sample = strings.TrimSpace(sample)
	if sample == "" {
		return
	}
	common.SetContextKey(c, constant.ContextKeyModerationSample, sample)
}

func moderationSample(c *gin.Context) string {
	if c == nil {
		return ""
	}
	return common.GetContextKeyString(c, constant.ContextKeyModerationSample)
}

// RecordSensitiveWordHit records a local sensitive-word or rejection-pool match.
func RecordSensitiveWordHit(c *gin.Context, info *relaycommon.RelayInfo, words []string, sample string) {
	recordModerationHit(c, info, model.ModerationSourceSensitiveWord, strings.Join(words, ", "), sample, false)
}

// RecordUpstreamErrorHit records an upstream error when it is a safety rejection.
func RecordUpstreamErrorHit(c *gin.Context, info *relaycommon.RelayInfo, apiErr *types.NewAPIError) {
	source, matched, block, ok := classifyUpstreamError(apiErr)
	if !ok {
		return
	}
	recordModerationHit(c, info, source, matched, moderationSample(c), block)
}

// RecordAdminRejectHit records a successful response that upstream still marked
// as a safety block (content filter, refusal, Gemini block reason).
func RecordAdminRejectHit(c *gin.Context, info *relaycommon.RelayInfo, reason string) {
	source, block, ok := classifyAdminReject(reason)
	if !ok {
		return
	}
	recordModerationHit(c, info, source, reason, moderationSample(c), block)
}

func recordModerationHit(c *gin.Context, info *relaycommon.RelayInfo, source, matched, sample string, block bool) {
	if c == nil {
		return
	}
	userID := c.GetInt(string(constant.ContextKeyUserId))
	if userID <= 0 {
		return
	}
	modelName := ""
	if info != nil {
		modelName = info.OriginModelName
	}
	_, err := model.RecordModerationHit(model.ModerationHit{
		UserId:    userID,
		Username:  c.GetString(string(constant.ContextKeyUserName)),
		TokenName: c.GetString("token_name"),
		RequestId: c.GetString(common.RequestIdKey),
		ModelName: modelName,
		Ip:        c.ClientIP(),
		Source:    source,
		Matched:   matched,
		Sample:    sample,
	}, block)
	if err != nil {
		logger.LogError(c, "moderation record failed: "+err.Error())
	}
}

func classifyUpstreamError(apiErr *types.NewAPIError) (source, matched string, block, ok bool) {
	if apiErr == nil {
		return "", "", false, false
	}
	if apiErr.GetErrorCode() == types.ErrorCodeSensitiveWordsDetected {
		return model.ModerationSourceSensitiveWord, string(types.ErrorCodeSensitiveWordsDetected), false, true
	}
	blob := strings.ToLower(string(apiErr.GetErrorCode()) + "\n" + apiErr.Error())
	oai := apiErr.ToOpenAIError()
	blob += "\n" + strings.ToLower(oai.Message) + "\n" + strings.ToLower(stringifyCode(oai.Code))
	if marker := firstMarker(blob, promptSafetyMarkers); marker != "" {
		return model.ModerationSourceUpstreamPrompt, marker, true, true
	}
	if marker := firstMarker(blob, outputSafetyMarkers); marker != "" {
		return model.ModerationSourceUpstreamOutput, marker, false, true
	}
	return "", "", false, false
}

func classifyAdminReject(reason string) (source string, block, ok bool) {
	reason = strings.TrimSpace(reason)
	if reason == "" || strings.Contains(strings.ToLower(reason), "gemini_empty_candidates") {
		return "", false, false
	}
	lower := strings.ToLower(reason)
	if strings.HasPrefix(lower, "gemini_block_reason=") {
		return model.ModerationSourceUpstreamPrompt, true, true
	}
	if firstMarker(lower, outputSafetyMarkers) != "" {
		return model.ModerationSourceUpstreamOutput, false, true
	}
	if firstMarker(lower, promptSafetyMarkers) != "" {
		return model.ModerationSourceUpstreamPrompt, true, true
	}
	return "", false, false
}

func firstMarker(blob string, markers []string) string {
	for _, marker := range markers {
		if strings.Contains(blob, marker) {
			return marker
		}
	}
	return ""
}

func stringifyCode(code any) string {
	switch v := code.(type) {
	case string:
		return v
	case types.ErrorCode:
		return string(v)
	default:
		return ""
	}
}
