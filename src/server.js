require('./install-safe-console').installSafeConsole();
const app = require('./app');
const {
  config,
  store,
  synchronizer,
  legislativeService,
  voteIndex,
  governmentPlanSummaryService,
  initializeRuntime,
} = require('./runtime');

let server;
let timer;
let snapshotRefreshTimer;
let identityRefreshTimer;
let voteIndexTimer;

function refreshIdentityVault() {
  if (!config.identityVaultRefreshOnStart) return;
  synchronizer.refreshIdentityVault()
    .then((count) => console.log(`Cofre temporário de identificação atualizado com ${count} vínculos oficiais.`))
    .catch((error) => console.error('Não foi possível atualizar o cofre temporário de identificação:', error.message));
}

function precomputeLatestGovernmentPlans() {
  const snapshot = store.getSnapshot();
  if (!snapshot?.candidates?.length) return;
  setImmediate(() => {
    governmentPlanSummaryService.precomputeCandidates(snapshot.candidates).catch((error) => {
      console.error('Falha na preparação local dos planos de governo:', error.message);
    });
    legislativeService.precomputeCandidates(snapshot.candidates).catch((error) => {
      console.error('Falha na preparação das explicações legislativas:', error.message);
    });
  });
}

async function start() {
  await initializeRuntime();
  server = app.listen(config.port, () => {
    console.log(`VotoClaro 2.0 disponível em http://localhost:${config.port}`);
    console.log(`Persistência: ${store.backend}`);
  });

  // Índice de votações: carrega o último salvo e atualiza em segundo plano (diário por padrão).
  if (config.voteIndexEnabled) {
    await voteIndex.load();
    voteIndex.ensureFresh();
    voteIndexTimer = setInterval(() => voteIndex.ensureFresh(), 60 * 60 * 1000);
    voteIndexTimer.unref();
  }

  const hasPersistedSnapshot = Boolean(store.getSnapshot());
  if (hasPersistedSnapshot) setImmediate(refreshIdentityVault);
  if (config.syncOnStart && !hasPersistedSnapshot) {
    synchronizer.synchronize('startup').then((meta) => {
      console.log(`Sincronização concluída: ${meta.candidateCount} candidaturas oficiais.`);
      precomputeLatestGovernmentPlans();
    }).catch((error) => {
      console.error('Falha na sincronização inicial:', error.message);
    });
  } else if (hasPersistedSnapshot) {
    console.log('Base persistida carregada; nenhuma sincronização de inicialização foi necessária.');
    precomputeLatestGovernmentPlans();
  }

  if (config.syncSchedulerEnabled) {
    timer = setInterval(() => {
      synchronizer.synchronize('scheduled')
        .then(() => precomputeLatestGovernmentPlans())
        .catch((error) => {
          console.error('Falha na sincronização agendada:', error.message);
        });
    }, config.syncIntervalMinutes * 60 * 1000);
    timer.unref();
  }

  snapshotRefreshTimer = setInterval(async () => {
    try {
      const changed = await store.refreshSnapshot();
      if (changed) console.log(`Nova versão oficial carregada no site: ${store.getSnapshot()?.meta?.importedAt || 'horário não informado'}.`);
    } catch (error) {
      console.error('Falha ao recarregar a versão publicada pelo sincronizador:', error.message);
    }
  }, config.snapshotRefreshSeconds * 1000);
  snapshotRefreshTimer.unref();

  if (config.identityVaultRefreshOnStart) {
    identityRefreshTimer = setInterval(refreshIdentityVault, config.syncIntervalMinutes * 60 * 1000);
    identityRefreshTimer.unref();
  }
}

async function shutdown(signal) {
  console.log(`Encerrando por ${signal}...`);
  if (timer) clearInterval(timer);
  if (snapshotRefreshTimer) clearInterval(snapshotRefreshTimer);
  if (identityRefreshTimer) clearInterval(identityRefreshTimer);
  if (voteIndexTimer) clearInterval(voteIndexTimer);
  if (server) await new Promise((resolve) => server.close(resolve));
  await store.close();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch((error) => {
  console.error('Não foi possível iniciar o VotoClaro:', error);
  process.exit(1);
});
