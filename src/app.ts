import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { ZodError } from 'zod';
import logger from './lib/logger';
import router from './routes/index';
const app = express();


if (process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}


app.use(helmet());


app.use(
  pinoHttp({
    logger,
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
  })
);

app.use(
  cors({
    origin: process.env.CLIENT_URL || 'http://localhost:5173',
    credentials: true,
  })
);

app.use(express.json());
app.use(cookieParser());


app.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

app.use(router);


app.use((_req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada' });
});


app.use(
  (
    error: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {

    if (error instanceof ZodError) {
      const details = error.issues.map((issue) => ({
        field: issue.path.join('.') || 'body',
        message: issue.message,
      }));
      const first = details[0]?.message ?? 'Revisa los datos enviados';
      return res.status(400).json({
        error: `Datos inválidos: ${first}`,
        details,
      });
    }

   
   
    const err = error as Error & {
      status?: number;
      statusCode?: number;
      type?: string;
    };
    const status = err.statusCode ?? err.status;
    if (status && status >= 400 && status < 500) {
      const message =
        err.type === 'entity.parse.failed'
          ? 'JSON inválido en el cuerpo de la petición'
          : 'Petición inválida';
      return res.status(status).json({ error: message });
    }

    logger.error({ err: error }, 'Error no manejado');
    res.status(500).json({ error: 'Error interno del servidor' });
  }
);

export default app;
