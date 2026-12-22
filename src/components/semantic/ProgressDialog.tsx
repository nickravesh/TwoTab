// =============================================================================
// TwoTab Intelligent Tab Grouping — Live Progress Feedback Dialog
// =============================================================================
// Features:
// 1. Honest progress indicators for downloading, loading, embedding, and clustering
// 2. Clear status messages without fabricated progress percentages
// 3. A time-left estimate from the measured pace, for long runs
// 4. Graceful abort/cancel capability without storage mutation
// =============================================================================

import { MODEL_DOWNLOAD_SIZE_LABEL } from '@/lib/semantic/constants';
import React, { useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Loader2, Download, Cpu, Sparkles, Layers, AlertCircle } from 'lucide-react';
import type { ModelDownloadProgress } from '@/lib/semantic';

export type PipelineStage =
  | 'idle'
  | 'downloading'
  | 'loading'
  | 'embedding'
  | 'clustering'
  | 'error';

interface ProgressDialogProps {
  open: boolean;
  stage: PipelineStage;
  downloadProgress?: ModelDownloadProgress | null;
  error?: string | null;
  onCancel?: () => void;
  /** Runs the same step again after a failure. */
  onRetry?: () => void;
}

/** "About 4 minutes left", from the pace so far; null until there is enough to go on. */
export function formatTimeLeft(elapsedMs: number, percent: number): string | null {
  if (elapsedMs < 5000 || percent < 3 || percent >= 100) return null;
  const leftMs = (elapsedMs * (100 - percent)) / percent;
  const minutes = Math.round(leftMs / 60000);
  if (minutes < 1) return 'Less than a minute left';
  if (minutes < 90) return `About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} left`;
  const hours = Math.round(minutes / 60);
  return `About ${hours} ${hours === 1 ? 'hour' : 'hours'} left`;
}

export const ProgressDialog: React.FC<ProgressDialogProps> = ({
  open,
  stage,
  downloadProgress,
  error,
  onCancel,
  onRetry,
}) => {
  // When the current stage started, for the time-left estimate.
  const stageStart = useRef<{ stage: PipelineStage; at: number }>({ stage, at: Date.now() });
  if (stageStart.current.stage !== stage) stageStart.current = { stage, at: Date.now() };

  const percent =
    (stage === 'downloading' || stage === 'embedding' || stage === 'clustering') &&
    downloadProgress?.progress !== undefined &&
    !isNaN(downloadProgress.progress)
      ? Math.min(100, Math.max(0, downloadProgress.progress))
      : null;
  const timeLeft =
    open && percent !== null && (stage === 'embedding' || stage === 'clustering')
      ? formatTimeLeft(Date.now() - stageStart.current.at, percent)
      : null;

  const getStageIcon = () => {
    switch (stage) {
      case 'downloading':
        return <Download className="w-5 h-5 text-primary motion-safe:animate-pulse" />;
      case 'loading':
        return <Cpu className="w-5 h-5 text-primary motion-safe:animate-pulse" />;
      case 'embedding':
        return <Sparkles className="w-5 h-5 text-primary motion-safe:animate-pulse" />;
      case 'clustering':
        return <Layers className="w-5 h-5 text-primary motion-safe:animate-pulse" />;
      case 'error':
        return <AlertCircle className="w-5 h-5 text-destructive" />;
      default:
        return <Loader2 className="w-5 h-5 text-primary animate-spin motion-reduce:animate-none" />;
    }
  };

  const getStageTitle = () => {
    switch (stage) {
      case 'downloading':
        return 'Downloading the AI Model...';
      case 'loading':
        return 'Starting the AI Model...';
      case 'embedding':
        return 'Reading Your Tabs...';
      case 'clustering':
        return 'Finding Related Tabs...';
      case 'error':
        return 'That did not work';
      default:
        return 'Processing Tabs...';
    }
  };

  const getStageDescription = () => {
    switch (stage) {
      case 'downloading': {
        const file = downloadProgress?.file || '';
        const isModel = file.includes('model.onnx') || file.endsWith('.onnx');
        if (downloadProgress?.progress !== undefined && !isNaN(downloadProgress.progress)) {
          const pct = Math.round(downloadProgress.progress);
          if (isModel && downloadProgress.loaded && downloadProgress.total) {
            const mbLoaded = (downloadProgress.loaded / (1024 * 1024)).toFixed(1);
            const mbTotal = (downloadProgress.total / (1024 * 1024)).toFixed(1);
            return `Downloading the model (${mbLoaded} MB of ${mbTotal} MB, ${pct}%)`;
          }
          return `Downloading the model (${pct}%)`;
        }
        return `Downloading the AI model (${MODEL_DOWNLOAD_SIZE_LABEL}). This happens only once.`;
      }
      case 'loading':
        return 'Getting the model ready on your device...';
      case 'embedding': {
        if (downloadProgress?.loaded && downloadProgress?.total) {
          return `Reading tab ${downloadProgress.loaded} of ${downloadProgress.total}...`;
        }
        return 'Reading your tab titles and sites...';
      }
      case 'clustering':
        return percent !== null
          ? `Grouping related tabs into topics (${Math.round(percent)}%)...`
          : 'Grouping related tabs into topics...';
      case 'error':
        return error || 'Something went wrong while reading your tabs.';
      default:
        return 'Please wait while TwoTab processes your tabs.';
    }
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onCancel?.()}>
      <DialogContent
        // A stray click must not stop a run that can take minutes; Cancel and Escape do.
        onInteractOutside={(e) => stage !== 'error' && e.preventDefault()}
        className="sm:max-w-[440px] p-6 rounded-2xl bg-card border-border shadow-xl">
        <DialogHeader className="space-y-2.5">
          <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center">
            {getStageIcon()}
          </div>
          <DialogTitle className="text-base font-bold text-foreground">
            {getStageTitle()}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground leading-relaxed">
            {getStageDescription()}
          </DialogDescription>
        </DialogHeader>

        {stage !== 'error' && (
          <div className="py-2 space-y-2">
            <div className="w-full bg-muted/60 h-2 rounded-full overflow-hidden relative">
              {percent !== null ? (
                <div
                  role="progressbar"
                  aria-label={getStageTitle()}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(percent)}
                  className="bg-primary h-full transition-all duration-300 motion-reduce:transition-none rounded-full"
                  style={{ width: `${percent}%` }}
                />
              ) : (
                <div className="bg-primary/80 h-full rounded-full w-full animate-pulse motion-reduce:animate-none" />
              )}
            </div>
            {timeLeft && (
              <p className="text-xs text-foreground/80 text-center" aria-live="polite">
                {timeLeft}
                {timeLeft !== 'Less than a minute left' && ' · keep this TwoTab tab open until it finishes'}
              </p>
            )}
            <p className="text-2xs text-muted-foreground text-center font-mono">
              {stage === 'downloading'
                ? 'Downloading model files from Hugging Face • your tabs are not sent'
                : 'Running on this device • your tabs are not sent anywhere'}
            </p>
          </div>
        )}

        <DialogFooter className="flex justify-end gap-2 pt-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onCancel?.()}
            className="rounded-lg text-xs"
          >
            {stage === 'error' ? 'Close' : 'Cancel'}
          </Button>
          {stage === 'error' && onRetry && (
            <Button size="sm" onClick={onRetry} className="rounded-lg text-xs">
              Try Again
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
