// =============================================================================
// TwoTab Intelligent Tab Grouping — First-Use Consent Dialog
// =============================================================================
// Features:
// 1. Transparent disclosure of the one-time model download (~23 MB)
// 2. Privacy: inference is on-device; the only request is the model download
//    from huggingface.co (no tab data is sent); works offline afterwards
// 3. Clear user opt-in before acquiring model weights
// 4. Conforms to TwoTab Design System and semantic tokens (AGENTS.md)
// =============================================================================

import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Sparkles, ShieldCheck, Download, HardDrive, Wifi } from 'lucide-react';
import { MODEL_DOWNLOAD_SIZE_LABEL } from '@/lib/semantic/constants';

interface ConsentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  /** The feature asking for the model; defaults to Intelligent Grouping. */
  title?: string;
  description?: string;
}

export const ConsentDialog: React.FC<ConsentDialogProps> = ({
  open,
  onOpenChange,
  onConfirm,
  title = 'Enable Intelligent Tab Grouping',
  description = 'TwoTab groups your tabs by topic with a small AI model that runs on your device. To turn this on, the model needs a one-time download.',
}) => {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px] p-6 rounded-2xl bg-card border-border shadow-xl">
        <DialogHeader className="space-y-2.5">
          <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
            <Sparkles className="w-5 h-5 text-primary" />
          </div>
          <DialogTitle className="text-base font-bold text-foreground tracking-tight">{title}</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground leading-relaxed">{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2.5 text-xs">
          <div className="flex items-start gap-3 p-3 rounded-xl bg-muted/40 border border-border/60">
            <HardDrive className="w-4 h-4 text-primary shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <span className="font-semibold text-foreground text-xs">{MODEL_DOWNLOAD_SIZE_LABEL} One-Time Download</span>
              <p className="text-muted-foreground text-[11px] leading-normal">
                Downloads the compact (8-bit) ONNX model (<code className="px-1.5 py-0.5 rounded bg-muted text-foreground font-mono text-[10px] border border-border/60">Xenova/all-MiniLM-L6-v2</code>) from <strong>huggingface.co</strong> into your browser&apos;s local cache. You can remove it later in Settings.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3 rounded-xl bg-muted/40 border border-border/60">
            <ShieldCheck className="w-4 h-4 text-success shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <span className="font-semibold text-foreground text-xs">100% Local &amp; Private</span>
              <p className="text-muted-foreground text-[11px] leading-normal">
                All inference runs completely inside your browser. Your tabs, titles, and URLs are <strong>never</strong> transmitted to external servers, cloud APIs, or telemetry services.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3 rounded-xl bg-muted/40 border border-border/60">
            <Wifi className="w-4 h-4 text-primary shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <span className="font-semibold text-foreground text-xs">Works Offline</span>
              <p className="text-muted-foreground text-[11px] leading-normal">
                Once downloaded and cached, the AI features work entirely offline without an active internet connection.
              </p>
            </div>
          </div>
        </div>

        <DialogFooter className="flex sm:justify-end gap-2 pt-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="rounded-lg text-xs"
          >
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => {
              onOpenChange(false);
              onConfirm();
            }}
            className="rounded-lg text-xs gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Download &amp; Enable
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
