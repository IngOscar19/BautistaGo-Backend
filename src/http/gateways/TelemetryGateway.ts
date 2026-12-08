import { Server, Socket } from 'socket.io';
import jwt, { JwtPayload } from 'jsonwebtoken';
import { z } from 'zod';
import { logger } from '../../infrastructure/logging/logger';
import type { OrderParticipants } from '../../domain/interfaces';

/** Consulta de participantes de un pedido, inyectada desde main.ts. */
export type ParticipantsLookup = (orderId: string) => Promise<OrderParticipants | null>;

const STAFF_ROLES = ['ADMIN', 'KITCHEN_OPERATOR'];

const GeoLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative(),
  speed: z.number().nonnegative().optional(),
});

export const TelemetryEmitSchema = z.object({
  orderId: z.string().uuid(),
  coords: GeoLocationSchema,
});

type TelemetryUser = JwtPayload & {
  id: string;
  role?: string;
};

interface DriverSubscribePayload {
  driverId?: string;
}

const TELEMETRY_MIN_INTERVAL_MS = 2000;

export class TelemetryGateway {
  private readonly lastTelemetryAt = new WeakMap<Socket, number>();
  /** Caché por socket de pedidos ya autorizados, para no consultar la BD en cada coordenada. */
  private readonly accessCache = new Map<string, Set<string>>();

  constructor(
    private readonly io: Server,
    private readonly findParticipants?: ParticipantsLookup
  ) {
    this.setup();
  }

  private setup(): void {
    this.io.use((socket, next) => {
      const token = socket.handshake.auth?.token;

      if (!token) {
        logger.warn('Conexión WebSocket rechazada: token ausente', {
          socketId: socket.id,
        });
        return next(new Error('Autenticación requerida'));
      }

      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET!);
        (socket as any).user = decoded;
        next();
      } catch (error) {
        logger.warn('Conexión WebSocket rechazada: token inválido o expirado', {
          socketId: socket.id,
          error: error instanceof Error ? error.message : 'Error desconocido',
        });
        next(new Error('Token WS inválido o expirado'));
      }
    });

    this.io.on('connection', (socket: Socket) => {
      const user = (socket as any).user as TelemetryUser | undefined;
      this.accessCache.set(socket.id, new Set<string>());

      logger.debug('Socket conectado', {
        socketId: socket.id,
        userId: user?.id,
        role: user?.role,
      });

      socket.on('kitchen:subscribe', () => {
        if (!user?.role || !STAFF_ROLES.includes(user.role)) {
          logger.warn('Suscripción a kitchen_room rechazada: rol no autorizado', {
            socketId: socket.id,
            role: user?.role,
          });
          return;
        }
        socket.join('kitchen_room');
      });

      // Sala privada del pedido: solo el cliente dueño, el repartidor asignado o personal interno
      socket.on('order:subscribe', async (orderId: unknown) => {
        const parsedId = z.string().uuid().safeParse(orderId);
        if (!parsedId.success) return;

        const allowed = await this.canAccessOrder(socket.id, user, parsedId.data);
        if (!allowed) {
          logger.warn('Suscripción a order_room rechazada: usuario no vinculado al pedido', {
            socketId: socket.id,
            userId: user?.id,
            orderId: parsedId.data,
          });
          return;
        }
        socket.join(`order_room_${parsedId.data}`);
      });

      socket.on('driver:subscribe', (payload?: DriverSubscribePayload) => {
        const requestedDriverId = payload?.driverId;
        const isAdmin = user?.role === 'ADMIN';
        const driverId = isAdmin && requestedDriverId ? requestedDriverId : user?.id;

        if (!driverId) {
          logger.warn('Suscripción a driver_room rechazada: driverId no disponible', {
            socketId: socket.id,
          });
          return;
        }

        if (!isAdmin && requestedDriverId && requestedDriverId !== user?.id) {
          logger.warn('Suscripción a driver_room rechazada: driverId no coincide con el token', {
            socketId: socket.id,
            requestedDriverId,
            userId: user?.id,
          });
          return;
        }

        socket.join(`driver_room_${driverId}`);
        logger.debug('Socket suscrito a driver_room', {
          socketId: socket.id,
          driverId,
        });
      });

      // El ACK confirma la recepción a la cola outbox del repartidor (incluso si el punto se descarta,
      // para que no lo reintente indefinidamente).
      socket.on('telemetry:emit', async (payload: unknown, ack?: (received: boolean) => void) => {
        try {
          await this.handleTelemetry(socket, user, payload);
        } finally {
          if (typeof ack === 'function') ack(true);
        }
      });

      socket.on('disconnect', () => {
        this.accessCache.delete(socket.id);
        logger.debug('Socket desconectado', { socketId: socket.id });
        socket.rooms.forEach(room => socket.leave(room));
      });
    });
  }

  private async handleTelemetry(socket: Socket, user: TelemetryUser | undefined, payload: unknown): Promise<void> {
    const now = Date.now();
    const lastEmittedAt = this.lastTelemetryAt.get(socket) ?? 0;

    if (now - lastEmittedAt < TELEMETRY_MIN_INTERVAL_MS) {
      logger.debug('Telemetría omitida por throttle', {
        socketId: socket.id,
        elapsedMs: now - lastEmittedAt,
      });
      return;
    }

    this.lastTelemetryAt.set(socket, now);

    const parsed = TelemetryEmitSchema.safeParse(payload);
    if (!parsed.success) {
      logger.warn('Telemetría descartada: payload inválido', {
        socketId: socket.id,
        errors: parsed.error.flatten(),
      });
      return;
    }

    const { orderId, coords } = parsed.data;

    // Solo el repartidor del pedido puede transmitir su ubicación
    if (user?.role !== 'DELIVERY_DRIVER' || !(await this.canAccessOrder(socket.id, user, orderId))) {
      logger.warn('Telemetría descartada: emisor no autorizado para el pedido', {
        socketId: socket.id,
        userId: user?.id,
        orderId,
      });
      return;
    }

    socket.to(`order_room_${orderId}`).emit('telemetry:location', {
      coords,
      timestamp: now,
    });
  }

  private async canAccessOrder(socketId: string, user: TelemetryUser | undefined, orderId: string): Promise<boolean> {
    if (!user?.id) return false;
    if (user.role && STAFF_ROLES.includes(user.role)) return true;
    if (!this.findParticipants) return false;

    const cache = this.accessCache.get(socketId);
    if (cache?.has(orderId)) return true;

    try {
      const participants = await this.findParticipants(orderId);
      if (!participants) return false;

      let allowed = false;
      if (user.role === 'CUSTOMER') {
        allowed = participants.customerId === user.id;
      } else if (user.role === 'DELIVERY_DRIVER') {
        // driverId nulo: pedido tomado antes de asignarse, se permite al repartidor
        allowed = participants.driverId === null || participants.driverId === user.id;
      }

      if (allowed) cache?.add(orderId);
      return allowed;
    } catch (error) {
      logger.error('Error al validar acceso al pedido', {
        orderId,
        error: error instanceof Error ? error.message : 'Error desconocido',
      });
      return false;
    }
  }
}
