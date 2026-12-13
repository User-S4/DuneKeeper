import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import type { FrameAnalysis } from '@app/shared';
import { FRAME_ANALYSIS_INSTRUCTIONS, FRAME_ANALYSIS_USER_TEXT } from '../prompt';
import { VisionOutputError, WireFrameSchema, toFrameAnalysis, type AnalyzeOptions, type FrameInput, type VisionProvider } from '../types';

export interface OpenAIProviderOptions {
  apiKey?: string;
  /** Required: pick a current vision-capable model in VLM_MODEL. */
  model: string;
}

export class OpenAIVisionProvider implements VisionProvider {
  readonly id = 'openai' as const;
  readonly model: string;
  private readonly client: OpenAI;

  constructor(opts: OpenAIProviderOptions) {
    this.client = new OpenAI(opts.apiKey ? { apiKey: opts.apiKey } : {});
    this.model = opts.model;
  }

  async analyzeFrame(frame: FrameInput, opts?: AnalyzeOptions): Promise<FrameAnalysis> {
    const response = await this.client.responses.parse(
      {
        model: this.model,
        instructions: frame.instructions ?? FRAME_ANALYSIS_INSTRUCTIONS,
        input: [
          {
            role: 'user',
            content: [
              { type: 'input_image', detail: 'high', image_url: `data:${frame.mimeType};base64,${frame.imageBase64}` },
              { type: 'input_text', text: FRAME_ANALYSIS_USER_TEXT },
            ],
          },
        ],
        text: { format: zodTextFormat(WireFrameSchema, 'frame_analysis') },
      },
      { signal: opts?.signal },
    );
    if (!response.output_parsed) throw new VisionOutputError('No parsed output returned', this.id, response.output_text);
    return toFrameAnalysis(response.output_parsed, this.id);
  }
}
