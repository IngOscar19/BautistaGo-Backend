import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';

import { authRoutes } from './http/routes/auth.routes';
import { orderRoutes } from './http/routes/order.routes';
import { productRoutes } from './http/routes/product.routes';
import { userRoutes } from './http/routes/user.routes';
import { analyticsRoutes } from './http/routes/analytics.routes';
import { driverRoutes } from './http/routes/driver.routes';
import { globalErrorHandler } from './http/middlewares/errorHandler';
import { requestLogger } from './http/middlewares/requestLogger';
import swaggerUi from 'swagger-ui-express';
import { swaggerSpec } from './infrastructure/swagger/swagger.config';

export const app = express();

// Seguridad HTTP
app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);
const allowedOrigins = (
  process.env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:3001,https://bautistago.app'
)
  .split(',')
  .map(o => o.trim());

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  })
);

// Mitigación de ataques de fuerza bruta (RNF 3.3.2)
app.use(
  rateLimit({
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 900000),
    max: Number(process.env.RATE_LIMIT_MAX ?? 100),
    message: { error: 'Demasiadas peticiones. Intenta más tarde.' },
  })
);

// Parsers
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true }));

// Logging de requests HTTP (winston)
app.use(requestLogger);

// Enrutador API REST
app.use('/api/auth', authRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/products', productRoutes);
app.use('/api/users', userRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/drivers', driverRoutes);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Documentación de API (Swagger UI)
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// Manejo centralizado de excepciones
app.use(globalErrorHandler);
