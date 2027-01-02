import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import authRoutes from './routes/auth.js';
import stateRoutes from './routes/state.js';
import whatsappRoutes from './routes/whatsapp.js';
import emailRoutes from './routes/email.js';
import productionSchedulingRoutes from './routes/productionScheduling.js';
import biometricRoutes from './routes/biometric.js';
import iclockRoutes from './routes/iclock.js';
import { startBiometricBackgroundWorker } from './services/biometricService.js';

const app = express();

app.use(cors({ origin: config.corsOrigin, credentials: true }));
app.use(express.json({ limit: '25mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'uma-api', database: !!config.databaseUrl });
});

app.use('/api/auth', authRoutes);
app.use('/api/state', stateRoutes);
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api/email', emailRoutes);
app.use('/api/production-planning', productionSchedulingRoutes);
app.use('/api/biometric', biometricRoutes);
app.use('/iclock', iclockRoutes);

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error.' });
});

app.listen(config.port, () => {
  console.log(`UMA API running on http://localhost:${config.port}`);
  startBiometricBackgroundWorker(60);
});
