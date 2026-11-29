package service

import (
	"testing"

	"github.com/QuantumNous/new-api/types"

	"github.com/stretchr/testify/assert"
)

func TestClassifyUpstreamError(t *testing.T) {
	tests := []struct {
		name    string
		err     *types.NewAPIError
		source  string
		matched string
		block   bool
		ok      bool
	}{
		{
			name: "nil",
			err:  nil,
			ok:   false,
		},
		{
			name:    "local sensitive word",
			err:     types.NewError(assert.AnError, types.ErrorCodeSensitiveWordsDetected),
			source:  "sensitive_word",
			matched: "sensitive_words_detected",
			ok:      true,
		},
		{
			name:   "grok safety marker",
			err:    types.NewError(assert.AnError, types.ErrorCodeBadResponse),
			source: "",
			ok:     false,
		},
	}
	// The third case is a plain bad response and must not count.
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			source, matched, block, ok := classifyUpstreamError(tt.err)
			assert.Equal(t, tt.ok, ok)
			assert.Equal(t, tt.source, source)
			assert.Equal(t, tt.matched, matched)
			assert.Equal(t, tt.block, block)
		})
	}

	safety := types.NewError(
		assert.AnError,
		types.ErrorCodeBadResponse,
	)
	// Rebuild with a message that carries the upstream marker.
	safety = types.NewOpenAIError(
		errString("Content violates usage guidelines"),
		types.ErrorCodeBadResponse,
		400,
	)
	source, matched, block, ok := classifyUpstreamError(safety)
	assert.True(t, ok)
	assert.Equal(t, "upstream_prompt", source)
	assert.Equal(t, "content violates usage guidelines", matched)
	assert.True(t, block)

	filtered := types.NewOpenAIError(errString("finish_reason=content_filter"), types.ErrorCodeBadResponse, 200)
	source, matched, block, ok = classifyUpstreamError(filtered)
	assert.True(t, ok)
	assert.Equal(t, "upstream_output", source)
	assert.Equal(t, "content_filter", matched)
	assert.False(t, block)
}

func TestClassifyAdminReject(t *testing.T) {
	tests := []struct {
		reason string
		source string
		block  bool
		ok     bool
	}{
		{reason: "", ok: false},
		{reason: "gemini_empty_candidates", ok: false},
		{reason: "gemini_block_reason=SAFETY", source: "upstream_prompt", block: true, ok: true},
		{reason: "openai_finish_reason=content_filter", source: "upstream_output", ok: true},
		{reason: "claude_stop_reason=refusal", source: "upstream_output", ok: true},
		{reason: "channel_timeout", ok: false},
	}
	for _, tt := range tests {
		t.Run(tt.reason, func(t *testing.T) {
			source, block, ok := classifyAdminReject(tt.reason)
			assert.Equal(t, tt.ok, ok)
			assert.Equal(t, tt.source, source)
			assert.Equal(t, tt.block, block)
		})
	}
}

type errString string

func (e errString) Error() string { return string(e) }
