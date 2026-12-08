import type { IOrderStatusState } from '../states/OrderState';
import { stateFromStatus } from '../states/OrderState';
import type { PricingType } from './Product';

export type OrderStatus =
  'PENDING_KITCHEN' | 'IN_PREPARATION' | 'READY_FOR_PICKUP' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';

export type OrderType = 'COUNTER' | 'DINE_IN' | 'DELIVERY';

export class OrderItem {
  constructor(
    public readonly productId: string,
    public readonly quantity: number, // Kilos o piezas
    public readonly unitPriceSnapshot: number,
    public readonly subtotal: number,
    public readonly notes?: string,
    public readonly pricingTypeSnapshot: PricingType = 'BY_PIECE'
  ) {}

  get unitPrice(): number {
    return this.unitPriceSnapshot;
  }
}

export class Order {
  private _state: IOrderStatusState;
  private _items: OrderItem[] = [];

  constructor(
    public readonly id: string,
    public readonly orderNumber: string,
    public readonly orderType: OrderType,
    public readonly customerId: string | null,
    public readonly deliveryAddress: string | null,
    items: OrderItem[],
    public readonly subtotal: number = 0,
    public readonly deliveryFee: number = 0,
    public readonly total: number = 0,
    public readonly driverId: string | null = null,
    status: OrderStatus = 'PENDING_KITCHEN',
    public readonly createdAt: Date = new Date(),
    public readonly version: number = 0,
    public readonly deliveryLat: number | null = null,
    public readonly deliveryLng: number | null = null,
    public readonly customerName: string | null = null,
    public readonly customerPhone: string | null = null
  ) {
    this._items = items;
    this._state = stateFromStatus(status);
  }

  get status(): OrderStatus {
    return this._state.getStatus();
  }
  get items(): ReadonlyArray<OrderItem> {
    return this._items;
  }

  calculateItemsTotal(): number {
    return this._items.reduce((sum, item) => sum + item.subtotal, 0);
  }

  advanceState(): void {
    this._state = this._state.next(this);
  }
  cancel(): void {
    this._state = this._state.cancel(this);
  }

  toJSON() {
    return {
      id: this.id,
      orderNumber: this.orderNumber,
      orderType: this.orderType,
      customerId: this.customerId,
      customerName: this.customerName,
      customerPhone: this.customerPhone,
      deliveryAddress: this.deliveryAddress,
      deliveryLat: this.deliveryLat,
      deliveryLng: this.deliveryLng,
      status: this.status,
      items: this._items.map(item => ({
        productId: item.productId,
        quantity: item.quantity,
        unitPriceSnapshot: item.unitPriceSnapshot,
        subtotal: item.subtotal,
        notes: item.notes,
        pricingTypeSnapshot: item.pricingTypeSnapshot,
      })),
      subtotal: this.subtotal,
      deliveryFee: this.deliveryFee,
      total: this.total,
      driverId: this.driverId,
      version: this.version,
      createdAt: this.createdAt,
    };
  }
}
