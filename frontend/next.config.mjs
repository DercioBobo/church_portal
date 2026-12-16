/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  basePath: '/portal',
  // JS/CSS served from Frappe's public folder at /assets/portal/
  // HTML pages stay in www/portal/ for routing
  assetPrefix: '/assets/portal',
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  // Servidor pequeno (2 GB, ERPNext ao lado): compilar num só processo e com um só CPU.
  // Com o "build worker" separado, quando o sistema o matava por falta de memória o
  // "next build" terminava com código 0 sem mensagem e sem gerar out/.
  experimental: {
    webpackBuildWorker: false,
    workerThreads: false,
    cpus: 1,
  },
};

export default nextConfig;
