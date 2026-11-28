import type { Viewport } from "next";
import { AcademicStandalone } from "@/components/AcademicPanel";

/** Çentikli telefonlarda tam ekran: güvenli alan boşlukları env(safe-area-inset-*) ile verilir. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/** Tek başına rota: telefonda tam ekran mobil düzen, masaüstünde tam genişlik web düzeni (panel kapsayıcı sorgusuyla uyum sağlar). */
export default function AkademisyenPage() {
  return <AcademicStandalone />;
}
