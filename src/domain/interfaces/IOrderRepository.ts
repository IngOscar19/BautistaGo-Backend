import type { Order, OrderStatus } from '../entities/Order';

export interface PaginationParams {
  page: number;
  limit: number;
}

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  totalPages: number;
}

export interface OrderFilters {
  status?: OrderStatus;
  driverId?: string;
}

export interface IOrderRepository {
  findById(id: string): Promise<Order | null>;
  findByStatus(status: OrderStatus): Promise<Order[]>;
  findByCustomerId(customerId: string, pagination: PaginationParams): Promise<PaginatedResult<Order>>;
  findAll(filters: OrderFilters, pagination: PaginationParams): Promise<PaginatedResult<Order>>;
  save(order: Order): Promise<Order>;
  updateStatus(id: string, status: OrderStatus, expectedVersion?: number): Promise<void>;
  assignDriver(orderId: string, driverId: string): Promise<void>;
  /** Libera al repartidor de su pedido actual (al entregar o cancelar). */
  releaseDriver(driverId: string): Promise<void>;
  /** Registra el cobro en efectivo contra entrega. */
  recordCashPayment(payment: CashPaymentRecord): Promise<void>;
  /** Cliente y repartidor vinculados a un pedido (para autorizar salas WebSocket). */
  findParticipants(orderId: string): Promise<OrderParticipants | null>;
}

export interface OrderParticipants {
  customerId: string | null;
  driverId: string | null;
}

export interface CashPaymentRecord {
  orderId: string;
  amount: number;
  amountTendered: number;
  changeDue: number;
}
