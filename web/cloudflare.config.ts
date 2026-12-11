export default {
  name: 'cloudkitchen-admin-tool',
  main: 'worker/index.js',
  compatibility_date: '2026-12-11',
  assets: {
    directory: './dist',
    binding: 'ASSETS',
    run_worker_first: ['/api/*'],
    not_found_handling: 'single-page-application',
  },
  observability: {
    enabled: true,
    traces: {
      enabled: true,
    },
  },
};
