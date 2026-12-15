import { GoogleGenAI, PartMediaResolutionLevel } from '@google/genai';
import { z } from 'zod';
import type { FrameAnalysis } from '@app/shared';
import { FRAME_ANALYSIS_INSTRUCTIONS, FRAME_ANALYSIS_USER_TEXT } from '../prompt';
import { VisionOutputError, WireFrameSchema, toFrameAnalysis, type AnalyzeOptions, type FrameInput, type VisionProvider } from '../types';

export interface GeminiProviderOptions {
  apiKey?: string;
  /** Required: pick a current vision-capable model in VLM_MODEL. */
  model: string;
}

const WIRE_JSON_SCHEMA = z.toJSONSchema(WireFrameSchema);

export class GeminiVisionProvider implements VisionProvider {
  readonly id = 'gemini' as const;
  readonly model: string;
  private readonly client: GoogleGenAI;
  /**
   * Gemini 3 shrinks photos by default, which loses bottle caps and paper scraps. This reads them at
   * full detail, for about twice the input tokens. Older models don't accept the setting.
   */
  private readonly detail: { mediaResolution?: { level: PartMediaResolutionLevel } };

  constructor(opts: GeminiProviderOptions) {
    this.client = new GoogleGenAI(opts.apiKey ? { apiKey: opts.apiKey } : {});
    this.model = opts.model;
    this.detail = /^gemini-3/.test(opts.model) ? { mediaResolution: { level: PartMediaResolutionLevel.MEDIA_RESOLUTION_ULTRA_HIGH } } : {};
  }

  async analyzeFrame(frame: FrameInput, opts?: AnalyzeOptions): Promise<FrameAnalysis> {
    const response = await this.client.models.generateContent({
      model: this.model,
      contents: [
        {
          role: 'user',
          parts: [{ inlineData: { mimeType: frame.mimeType, data: frame.imageBase64 }, ...this.detail }, { text: FRAME_ANALYSIS_USER_TEXT }],
        },
      ],
      config: {
        systemInstruction: frame.instructions ?? FRAME_ANALYSIS_INSTRUCTIONS,
        responseMimeType: 'application/json',
        responseJsonSchema: WIRE_JSON_SCHEMA,
        abortSignal: opts?.signal,
      },
    });
    const text = response.text;
    if (!text) throw new VisionOutputError('Empty response', this.id);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new VisionOutputError('Response was not valid JSON', this.id, text);
    }
    return toFrameAnalysis(json, this.id);
  }
}
