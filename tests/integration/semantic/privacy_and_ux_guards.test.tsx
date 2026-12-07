/**
 * Tier 1 Feature Coverage: UX Entrypoint, Consent, Progress & Diagnostic Logging
 *
 * Feature 16: Dashboard Action Button (R6)
 * Feature 17: First-Use Consent Modal (R6)
 * Feature 18: Granular Progress Feedback (R6)
 * Feature 19: Diagnostic Logging (R6)
 *
 * These tests exercise the real components and source files. (An earlier
 * version asserted on local string literals only and could never fail.)
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { ConsentDialog } from '@/components/semantic/ConsentDialog';
import { ProgressDialog, type PipelineStage } from '@/components/semantic/ProgressDialog';

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

describe('Tier 1: Dashboard UX, Consent & Diagnostics (Features 16, 17, 18, 19)', () => {
  describe('Feature 16: Dashboard Action Button (R6)', () => {
    const app = read('src/entrypoints/tabs/App.tsx');

    it('16.1 the dashboard renders a "Group Intelligently" button', () => {
      expect(app).toContain('Group Intelligently');
    });

    it('16.2 grouping is never started automatically by the background worker', () => {
      const background = read('src/entrypoints/background.ts');
      expect(background).not.toMatch(/@\/lib\/semantic|clusterTabs|applyReorganization/);
    });

    it('16.3 the button is only shown when there are saved groups', () => {
      expect(app).toMatch(/activeTab === 'dashboard' && groups\.length > 0 && \(\s*<Button[\s\S]{0,400}handleOpenIntelligentGrouping/);
    });

    it('16.4 the button is disabled while a run is in progress', () => {
      expect(app).toMatch(/onClick=\{\(\) => handleOpenIntelligentGrouping\(\)\}\s*\n\s*disabled=\{aiBusy\}/);
      expect(app).toContain('if (aiBusy) return;');
    });
  });

  describe('Feature 17: First-Use Consent Modal (R6)', () => {
    it('17.1 discloses the ~90 MB download, the model and where it comes from', () => {
      render(<ConsentDialog open onOpenChange={() => {}} onConfirm={() => {}} />);
      expect(screen.getByText(/~90 MB One-Time Download/i)).toBeDefined();
      expect(screen.getByText('Xenova/all-MiniLM-L6-v2')).toBeDefined();
      expect(screen.getByText('huggingface.co')).toBeDefined();
    });

    it('17.2 states that tab data never leaves the device', () => {
      render(<ConsentDialog open onOpenChange={() => {}} onConfirm={() => {}} />);
      expect(screen.getByText(/100% Local & Private/i)).toBeDefined();
    });

    it('17.3 Cancel closes the dialog without starting a download', () => {
      const onConfirm = vi.fn();
      const onOpenChange = vi.fn();
      render(<ConsentDialog open onOpenChange={onOpenChange} onConfirm={onConfirm} />);
      fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
      expect(onConfirm).not.toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('17.4 "Download & Enable" confirms', () => {
      const onConfirm = vi.fn();
      render(<ConsentDialog open onOpenChange={() => {}} onConfirm={onConfirm} />);
      fireEvent.click(screen.getByRole('button', { name: /Download & Enable/i }));
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it('17.5 is an accessible dialog with a title', () => {
      render(<ConsentDialog open onOpenChange={() => {}} onConfirm={() => {}} />);
      const dialog = screen.getByRole('dialog');
      expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
    });
  });

  describe('Feature 18: Granular Progress Feedback (R6)', () => {
    const titles: Record<Exclude<PipelineStage, 'idle'>, RegExp> = {
      downloading: /Downloading Local AI Model/i,
      loading: /Initializing/i,
      embedding: /Analyzing Tab Semantics/i,
      clustering: /Discovering Related Tab Groups/i,
      error: /Analysis Failed/i,
    } as Record<Exclude<PipelineStage, 'idle'>, RegExp>;

    it('18.1 shows a distinct title for each stage', () => {
      for (const [stage, title] of Object.entries(titles)) {
        const { unmount } = render(<ProgressDialog open stage={stage as PipelineStage} />);
        expect(screen.getByText(title)).toBeDefined();
        unmount();
      }
    });

    it('18.2 reports real byte counts for the model download', () => {
      render(
        <ProgressDialog
          open
          stage="downloading"
          downloadProgress={{ status: 'progress', file: 'onnx/model.onnx', progress: 50, loaded: 45 * 1024 * 1024, total: 90 * 1024 * 1024 } as any}
        />
      );
      expect(screen.getByText(/45\.0 MB \/ 90\.0 MB — 50%/)).toBeDefined();
    });

    it('18.3 surfaces the error message', () => {
      render(<ProgressDialog open stage="error" error="Network dropped" />);
      expect(screen.getByText('Network dropped')).toBeDefined();
    });

    it('18.4 does not claim "zero network" while downloading', () => {
      render(<ProgressDialog open stage="downloading" />);
      expect(screen.queryByText(/Zero network/i)).toBeNull();
      expect(screen.getByText(/Downloading model files from Hugging Face/i)).toBeDefined();
    });
  });

  describe('Feature 19: Diagnostic Logging (R6)', () => {
    const semanticSources = ['src/lib/semantic/embeddingProvider.ts', 'src/lib/semantic/reorganizer.ts', 'src/workers/embedding.worker.ts'];

    it('19.1 semantic diagnostics are prefixed with "[TwoTab AI]"', () => {
      for (const file of semanticSources) {
        const calls = read(file).match(/console\.(log|warn|error)\(\s*[`'"][^`'"]*/g) || [];
        for (const call of calls) expect(call).toMatch(/\[TwoTab AI\]/);
      }
    });

    it('19.2 logs never interpolate tab titles or URLs', () => {
      for (const file of semanticSources) {
        expect(read(file)).not.toMatch(/console\.(log|warn|error)\([^)]*\b(tab|t)\.(url|title)\b/);
      }
    });
  });
});
