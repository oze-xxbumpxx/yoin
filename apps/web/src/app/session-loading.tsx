import { WaveformLogo } from "../components/ui/waveform-logo";

export function SessionLoading() {
  return (
    <div data-session-loading="" role="status" className="flex justify-center">
      <span className="sr-only">読み込んでいます</span>
      <WaveformLogo className="text-[32px]" />
    </div>
  );
}
