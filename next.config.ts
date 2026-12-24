import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      // vinext applies this limit to every multipart POST without an action id,
      // including /api/admin/documents. Keep it above RAG_MAX_PDF_BYTES (10 MB
      // by default) plus multipart overhead, or larger course PDFs get a 413.
      bodySizeLimit: "12mb",
    },
  },
};

export default nextConfig;
