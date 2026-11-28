import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { UserBadge } from "@/components/UserBadge";

const inter = Inter({
  variable: "--font-inter",
  weight: ["400", "500", "600", "700"],
  subsets: ["latin", "latin-ext"],
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  weight: ["500", "600", "700"],
  subsets: ["latin", "latin-ext"],
});

export const metadata: Metadata = {
  title: "TEMİS · Temizlik İzin Sistemi",
  description: "TEMİS: akademisyen ofisleri için gizliliğe saygılı temizlik koordinasyonu",
};

/** Çentikli telefonlarda env(safe-area-inset-*) dolgusu için */
export const viewport: Viewport = {
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="tr" className={`${inter.variable} ${spaceGrotesk.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-ground font-sans text-ink">
        <TooltipProvider delay={150}>{children}</TooltipProvider>
        <Toaster position="top-center" closeButton />
        <UserBadge />
      </body>
    </html>
  );
}
