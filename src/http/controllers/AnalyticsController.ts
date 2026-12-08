import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../../infrastructure/db/prisma.client';

const querySchema = z.object({
  startDate: z.string().datetime(),
  endDate: z.string().datetime(),
});

export const AnalyticsController = {
  async getMetrics(req: Request, res: Response, next: NextFunction) {
    try {
      const parsed = querySchema.parse(req.query);

      const start = new Date(parsed.startDate);
      const end = new Date(parsed.endDate);

      const [salesAgg, totalOrders, topItems] = await prisma.$transaction([
        prisma.order.aggregate({
          _sum: { total: true },
          _avg: { total: true },
          where: {
            status: 'DELIVERED',
            createdAt: { gte: start, lte: end },
          },
        }),
        prisma.order.count({
          where: { createdAt: { gte: start, lte: end } },
        }),
        prisma.orderItem.groupBy({
          by: ['productId'],
          _sum: { quantity: true },
          orderBy: { _sum: { quantity: 'desc' } },
          take: 5,
        }),
      ]);

      // Tiempo Cazo-Entrega: minutos promedio entre la creación del pedido y su entrega.
      // Un pedido DELIVERED ya no se modifica, por lo que updated_at = momento de entrega.
      const deliveryTimeRows = await prisma.$queryRaw<Array<{ avg_minutes: number | null }>>`
        SELECT AVG(EXTRACT(EPOCH FROM (updated_at - created_at)) / 60)::float AS avg_minutes
        FROM orders
        WHERE status = 'DELIVERED'
          AND order_type = 'DELIVERY'
          AND created_at BETWEEN ${start} AND ${end}
      `;
      const avgMinutes = deliveryTimeRows[0]?.avg_minutes;

      res.json({
        avgDeliveryMinutes: avgMinutes != null ? Number(avgMinutes.toFixed(1)) : null,
        totalSales: Number(salesAgg._sum.total ?? 0),
        averageTicket: Number(Number(salesAgg._avg.total ?? 0).toFixed(2)),
        totalOrders,
        topItems,
      });
    } catch (err) {
      next(err);
    }
  },
};
