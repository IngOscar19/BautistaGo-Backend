import { Router } from 'express';
import { authenticateJwt, requireRole } from '../middlewares/auth.middleware';
import { asyncHandler } from '../middlewares/asyncHandler';
import { DriverController } from '../controllers/DriverController';

export const driverRoutes = Router();

/**
 * @swagger
 * /api/drivers/me/availability:
 *   patch:
 *     summary: Pausar o reanudar el turno del repartidor autenticado
 *     tags: [Drivers]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [isAvailable]
 *             properties:
 *               isAvailable:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Disponibilidad actualizada
 *       409:
 *         description: Tiene una entrega en curso
 */
driverRoutes.patch(
  '/me/availability',
  authenticateJwt,
  requireRole('DELIVERY_DRIVER'),
  asyncHandler(DriverController.updateMyAvailability)
);
