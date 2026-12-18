import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pg usa modulos nativos opcionales: se carga desde node_modules en runtime.
  serverExternalPackages: ["pg"],
};

export default nextConfig;
