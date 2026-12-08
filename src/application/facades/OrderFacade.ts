import type {
  IOrderRepository,
  IWebSocketBroadcaster,
  INotificationService,
  OrderFilters,
  PaginationParams,
  PaginatedResult,
} from '../../domain/interfaces';
import type { Order, OrderStatus } from '../../domain/entities/Order';
import { OrderFactory } from '../factories/OrderFactory';
import type { CreateOrderDTO } from '../dtos/CreateOrderDTO';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../shared/errors/AppError';
import type { UserRole } from '../../domain/entities/User';

/** Usuario que ejecuta la acción (tomado del JWT). */
export interface OrderActor {
  id: string;
  role: UserRole;
}

export interface AdvanceStatusOptions {
  customerFcmToken?: string;
  receivedCash?: number;
  actor?: OrderActor;
}

export class OrderFacade {
  constructor(
    private readonly orderRepo: IOrderRepository,
    private readonly broadcaster: IWebSocketBroadcaster,
    private readonly notifications?: INotificationService
  ) {}

  async createOrder(dto: CreateOrderDTO): Promise<Order> {
    const order = OrderFactory.create(dto);
    const savedOrder = await this.orderRepo.save(order);

    // Alerta inmediata a pantalla de cocina (RF3)
    this.broadcaster.broadcastToRoom('kitchen_room', 'order:new', {
      orderId: savedOrder.id,
      orderNumber: savedOrder.orderNumber,
      items: savedOrder.items,
    });

    return savedOrder;
  }

  async getOrderById(orderId: string): Promise<Order | null> {
    return await this.orderRepo.findById(orderId);
  }

  async getOrdersByStatus(status: OrderStatus): Promise<Order[]> {
    return await this.orderRepo.findByStatus(status);
  }

  async getAll(filters: OrderFilters, pagination: PaginationParams): Promise<PaginatedResult<Order>> {
    return await this.orderRepo.findAll(filters, pagination);
  }

  async assignDriver(orderId: string, driverId: string): Promise<void> {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new NotFoundError(`Pedido ${orderId}`);

    await this.orderRepo.assignDriver(orderId, driverId);

    this.broadcaster.broadcastToRoom(`driver_room_${driverId}`, 'order:assigned', {
      orderId,
      driverId,
      orderNumber: order.orderNumber,
      status: order.status,
    });
  }

  async advanceStatus(orderId: string, options: AdvanceStatusOptions = {}): Promise<Order> {
    const { customerFcmToken, receivedCash, actor } = options;
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new NotFoundError(`Pedido ${orderId}`);

    const previousStatus = order.status;
    const isDriver = actor?.role === 'DELIVERY_DRIVER';

    if (isDriver && previousStatus !== 'READY_FOR_PICKUP' && previousStatus !== 'OUT_FOR_DELIVERY') {
      throw new ForbiddenError('El repartidor solo puede tomar pedidos listos o entregar pedidos en ruta');
    }
    if (isDriver && order.driverId && order.driverId !== actor.id) {
      throw new ForbiddenError('Este pedido está asignado a otro repartidor');
    }

    // Validación de cobro en efectivo antes de cerrar la entrega
    if (previousStatus === 'OUT_FOR_DELIVERY' && receivedCash !== undefined && receivedCash < order.total) {
      throw new BadRequestError(
        `Monto insuficiente: se recibieron $${receivedCash.toFixed(2)} y el total es $${order.total.toFixed(2)}`,
        'INSUFFICIENT_CASH'
      );
    }

    order.advanceState();
    await this.orderRepo.updateStatus(orderId, order.status, order.version);

    // El repartidor que toma un pedido de la Bolsa Libre queda asignado a él
    if (isDriver && order.status === 'OUT_FOR_DELIVERY' && !order.driverId) {
      await this.orderRepo.assignDriver(orderId, actor.id);
    }

    if (order.status === 'DELIVERED') {
      if (receivedCash !== undefined) {
        await this.orderRepo.recordCashPayment({
          orderId,
          amount: order.total,
          amountTendered: receivedCash,
          changeDue: Number((receivedCash - order.total).toFixed(2)),
        });
      }
      const driverId = order.driverId ?? (isDriver ? actor.id : null);
      if (driverId) await this.orderRepo.releaseDriver(driverId);
    }

    // Notificación en tiempo real a clientes conectados
    this.broadcaster.broadcastToRoom(`order_room_${orderId}`, 'order:status_changed', {
      orderId,
      status: order.status,
    });

    if (customerFcmToken && this.notifications) {
      await this.notifications.sendPush(
        customerFcmToken,
        'Actualización de tu pedido',
        `El pedido ahora está: ${order.status}`,
        { orderId }
      );
    }

    return order;
  }

  async cancelOrder(orderId: string, actor?: OrderActor, reason?: string): Promise<Order> {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new NotFoundError(`Pedido ${orderId}`);

    if (actor?.role === 'DELIVERY_DRIVER') {
      // El repartidor solo puede reportar entrega fallida de su propio pedido en ruta
      if (order.status !== 'OUT_FOR_DELIVERY') {
        throw new ForbiddenError('El repartidor solo puede reportar entregas fallidas de pedidos en ruta');
      }
      if (order.driverId && order.driverId !== actor.id) {
        throw new ForbiddenError('Este pedido está asignado a otro repartidor');
      }
      if (!reason) {
        throw new BadRequestError('Debe indicar el motivo de la entrega fallida');
      }
    }

    order.cancel();
    await this.orderRepo.updateStatus(orderId, order.status, order.version);

    if (order.driverId) await this.orderRepo.releaseDriver(order.driverId);

    this.broadcaster.broadcastToRoom(`order_room_${orderId}`, 'order:status_changed', {
      orderId,
      status: order.status,
    });

    return order;
  }

  async getCustomerHistory(customerId: string, pagination: PaginationParams): Promise<PaginatedResult<Order>> {
    return await this.orderRepo.findByCustomerId(customerId, pagination);
  }
}
