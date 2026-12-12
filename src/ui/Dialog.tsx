import * as RadixDialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  /** Blocks closing while something irreversible is in progress. */
  locked?: boolean;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  locked = false,
}: DialogProps) {
  return (
    <RadixDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!locked || next) onOpenChange(next);
      }}
    >
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-[#0b0e10]/45" />
        <RadixDialog.Content className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[min(calc(100vw-2rem),30rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl bg-raised p-6 text-ink shadow-[0_0_0_1px_var(--line),0_24px_48px_-24px_rgb(0_0_0/0.4)]">
          <div className="flex items-start justify-between gap-4">
            <RadixDialog.Title className="font-display text-xl">
              {title}
            </RadixDialog.Title>
            {!locked && (
              <RadixDialog.Close
                aria-label="Close"
                className="-mt-1 -mr-2 rounded-md p-2 text-muted hover:bg-sunken hover:text-ink"
              >
                <X className="size-4" />
              </RadixDialog.Close>
            )}
          </div>
          {description ? (
            <RadixDialog.Description className="mt-2 text-muted">
              {description}
            </RadixDialog.Description>
          ) : (
            <RadixDialog.Description className="sr-only">
              {title}
            </RadixDialog.Description>
          )}
          <div className="mt-5">{children}</div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
