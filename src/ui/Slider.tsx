import * as RadixSlider from "@radix-ui/react-slider";

interface SliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  label: string;
  valueText?: string;
  onValueChange: (value: number) => void;
  onValueCommit?: (value: number) => void;
}

export function Slider({
  value,
  min,
  max,
  step = 1,
  disabled = false,
  label,
  valueText,
  onValueChange,
  onValueCommit,
}: SliderProps) {
  return (
    <RadixSlider.Root
      value={[value]}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onValueChange={([next]) => {
        if (next !== undefined) onValueChange(next);
      }}
      onValueCommit={([next]) => {
        if (next !== undefined) onValueCommit?.(next);
      }}
      className="group relative flex h-7 w-full cursor-pointer touch-none select-none items-center data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45"
    >
      <RadixSlider.Track className="relative h-[3px] grow rounded-full bg-line-strong">
        <RadixSlider.Range className="absolute h-full rounded-full bg-accent" />
      </RadixSlider.Track>
      <RadixSlider.Thumb
        aria-label={label}
        aria-valuetext={valueText}
        className="block size-4 rounded-full border-2 border-accent bg-raised transition-transform group-active:scale-110"
      />
    </RadixSlider.Root>
  );
}
