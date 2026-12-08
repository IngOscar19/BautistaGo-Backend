import { Request, Response, NextFunction } from 'express';
import { OrderFacade } from '../../application/facades/OrderFacade';
import { PrismaOrderRepository } from '../../infrastructure/db/PrismaOrderRepository';
import { SocketBroadcaster } from '../../infrastructure/websockets/SocketBroadcaster';
import { FcmService } from '../../infrastructure/notifications/FcmService';
import { io } from '../../infrastructure/websockets/io';
import { CreateOrderSchema } from '../../application/dtos/CreateOrderDTO';
import {
  AdvanceOrderStatusSchema,
  AssignDriverSchema,
  CancelOrderSchema,
  ListOrdersQuerySchema,
} from '../../application/dtos/OrderDTOs';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware';
import type { OrderStatus } from '../../domain/entities/Order';
import { NotFoundError, UnauthorizedError } from '../../shared/errors/AppError';

const orderRepo = new PrismaOrderRepository();
const fcmService = new FcmService();

const getFacade = () => {
  const broadcaster = new SocketBroadcaster(io);
  return new OrderFacade(orderRepo, broadcaster, fcmService);
};

export const OrderController = {
  async create(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const parsed = CreateOrderSchema.parse(req.body);
      const facade = getFacade();
      const order = await facade.createOrder({
        ...parsed,
        customerId: req.user?.id ?? null,
      });

      res.status(201).json(order);
    } catch (err) {
      next(err);
    }
  },

  async getAll(req: Request, res: Response, next: NextFunction) {
    try {
      const query = ListOrdersQuerySchema.parse(req.query);
      const facade = getFacade();
      const result = await facade.getAll(
        { status: query.status, driverId: query.driverId },
        { page: query.page, limit: query.limit }
      );

      res.json(result);
    } catch (err) {
      next(err);
    }
  },

  async getById(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const facade = getFacade();
      const order = await facade.getOrderById(id);

      if (!order) {
        throw new NotFoundError('Pedido');
      }

      res.json(order);
    } catch (err) {
      next(err);
    }
  },

  async getByStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const { status } = req.params;
      const facade = getFacade();
      const orders = await facade.getOrdersByStatus(status as OrderStatus);
      res.json(orders);
    } catch (err) {
      next(err);
    }
  },

  async advanceStatus(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const parsed = AdvanceOrderStatusSchema.parse(req.body ?? {});

      const facade = getFacade();
      const updated = await facade.advanceStatus(id, {
        customerFcmToken: parsed.customerFcmToken,
        receivedCash: parsed.receivedCash,
        actor: req.user ? { id: req.user.id, role: req.user.role } : undefined,
      });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  },

  async assignDriver(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { driverId } = AssignDriverSchema.parse(req.body ?? {});

      const facade = getFacade();
      await facade.assignDriver(id, driverId);

      res.json({ message: 'Repartidor asignado correctamente' });
    } catch (err) {
      next(err);
    }
  },

  async cancel(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { reason, notes } = CancelOrderSchema.parse(req.body ?? {});
      const fullReason = [reason, notes].filter(Boolean).join(' — ') || undefined;

      const facade = getFacade();
      const cancelled = await facade.cancelOrder(
        id,
        req.user ? { id: req.user.id, role: req.user.role } : undefined,
        fullReason
      );
      res.json(cancelled);
    } catch (err) {
      next(err);
    }
  },

  async getCustomerHistory(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const customerId = req.user?.id;
      if (!customerId) {
        throw new UnauthorizedError('No autenticado');
      }

      const query = ListOrdersQuerySchema.parse(req.query);

      const facade = getFacade();
      const history = await facade.getCustomerHistory(customerId, {
        page: query.page,
        limit: query.limit,
      });
      res.json(history);
    } catch (err) {
      next(err);
    }
  },
};
