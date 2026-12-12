import { type ReactNode, useRef } from "react";

import { Button } from "./Button";

interface FileButtonProps {
  accept: string;
  onFile: (file: File) => void;
  children: ReactNode;
  variant?: "primary" | "secondary" | "quiet";
  size?: "sm" | "md";
  disabled?: boolean;
}

export function FileButton({
  accept,
  onFile,
  children,
  variant = "secondary",
  size = "md",
  disabled,
}: FileButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        variant={variant}
        size={size}
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        {children}
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        hidden
        onChange={(ev) => {
          const file = ev.target.files?.[0];
          ev.target.value = "";
          if (file) onFile(file);
        }}
      />
    </>
  );
}
