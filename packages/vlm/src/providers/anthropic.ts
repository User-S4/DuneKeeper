import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { FrameAnalysis } from '@app/shared';
import { FRAME_ANALYSIS_INSTRUCTIONS, FRAME_ANALYSIS_USER_TEXT } from '../prompt';
import { VisionOutputError, WireFrameSchema, toFrameAnalysis, type AnalyzeOptions, type FrameInput, type VisionProvider } from '../types';

export const ANTHROPIC_DEFAULT_MODEL = 'claude-opus-5-5';

export type AnthropicEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AnthropicProviderOptions {
  apiKey?: string;
  model?: string;
  effort?: AnthropicEffort;
}

export class AnthropicVisionProvider implements VisionProvider {
  readonly id = 'anthropic' as const;
  readonly model: string;
  private readonly client: Anthropic;
  private readonly effort: AnthropicEffort;

  constructor(opts: AnthropicProviderOptions = {}) {
    // With no apiKey the SDK resolves credentials from the environment (ANTHROPIC_API_KEY, or a CLI login profile).
    this.client = opts.apiKey ? new Anthropic({ apiKey: opts.apiKey }) : new Anthropic();
    this.model = opts.model || ANTHROPIC_DEFAULT_MODEL;
    this.effort = opts.effort ?? 'medium';
  }

  async analyzeFrame(frame: FrameInput, opts?: AnalyzeOptions): Promise<FrameAnalysis> {
    const response = await this.client.beta.messages.parse(
      {
        model: this.model,
        max_tokens: 4096,
        // Server-side fallback re-runs the request on another model if this one declines.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: frame.instructions ?? FRAME_ANALYSIS_INSTRUCTIONS,
        output_config: { effort: this.effort, format: betaZodOutputFormat(WireFrameSchema) },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: frame.mimeType, data: frame.imageBase64 } },
              { type: 'text', text: FRAME_ANALYSIS_USER_TEXT },
            ],
          },
        ],
      },
      { signal: opts?.signal },
    );

    if (response.stop_reason === 'refusal') {
      throw new VisionOutputError(`Model declined (${response.stop_details?.category ?? 'unknown'})`, this.id);
    }
    if (response.stop_reason === 'max_tokens') {
      throw new VisionOutputError('Output truncated at max_tokens', this.id);
    }
    if (!response.parsed_output) throw new VisionOutputError('No parsed output returned', this.id, response.content);
    return toFrameAnalysis(response.parsed_output, this.id);
  }
}
