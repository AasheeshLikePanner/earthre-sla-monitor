import type { Metadata } from "next";
import { UploadNotFound } from "@/components/upload-not-found";

export const metadata: Metadata = {
  title: "Upload not found",
  robots: { index: false },
};

// Proxy rewrites missing /uploads/:id requests here with a 404 status. This
// route also exists for direct hits, which is harmless.
export default function UploadNotFoundPage() {
  return <UploadNotFound />;
}
