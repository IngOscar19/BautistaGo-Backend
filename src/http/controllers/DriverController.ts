import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/db/prisma.client';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware';
import { ConflictError, NotFoundError, UnauthorizedError } from '../../shared/errors/AppError';

const AvailabilitySchema = z.object({
  isAvailable: z.boolean(),
});

export const DriverController = {
  /** Pausa o reanuda el turno del repartidor autenticado. */
  async updateMyAvailability(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError();

      const { isAvailable } = AvailabilitySchema.parse(req.body ?? {});

      const driver = await prisma.deliveryDriver.findUnique({ where: { userId } });
      if (!driver) throw new NotFoundError('Repartidor');

      if (!isAvailable && driver.currentOrderId) {
        throw new ConflictError('No puedes pausar el turno con una entrega en curso');
      }

      const updated = await prisma.deliveryDriver.update({
        where: { userId },
        data: { isAvailable },
        select: { userId: true, isAvailable: true, currentOrderId: true },
      });

      res.json(updated);
    } catch (err) {
      next(err);
    }
  },
};
