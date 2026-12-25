import { getOverlayRelease } from "@/lib/overlayRelease";
import ShortsOverlayFrame from "../overlay-shorts/ShortsOverlayFrame";

export const dynamic = "force-dynamic";

export default function NewOverlayPage() {
  return <ShortsOverlayFrame variant="deck" overlayRelease={getOverlayRelease()} />;
}
