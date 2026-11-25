import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Dummy CRM Portal",
  description: "A demo CRM portal for learning and demonstrating CRM functionality. All data is fictional.",
};

/**
 * Root layout: document shell only. The CRM shell, data provider and the
 * authentication gate live in src/app/(crm)/layout.tsx; the login and
 * account screens (src/app/login, src/app/auth) render without them.
 */
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="font-sans">{children}</body>
    </html>
  );
}
