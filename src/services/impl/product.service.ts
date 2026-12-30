
import {type Cradle} from '@fastify/awilix';
import {eq} from 'drizzle-orm';
import {type INotificationService} from '../notifications.port.js';
import {products, type Product} from '@/db/schema.js';
import {type Database} from '@/db/type.js';

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export class ProductService {
	private readonly ns: INotificationService;
	private readonly db: Database;

	public constructor({ns, db}: Pick<Cradle, 'ns' | 'db'>) {
		this.ns = ns;
		this.db = db;
	}

	public async notifyDelay(
		leadTime: number,
		product: Product,
	): Promise<void> {
		await this.db
			.update(products)
			.set({leadTime})
			.where(eq(products.id, product.id));

		this.ns.sendDelayNotification(leadTime, product.name);
	}

	public async processProduct(product: Product): Promise<void> {
		switch (product.type) {
			case 'NORMAL': {
				await this.handleNormalProduct(product);
				break;
			}

			case 'SEASONAL': {
				await this.handleSeasonalProduct(product);
				break;
			}

			case 'EXPIRABLE': {
				await this.handleExpiredProduct(product);
				break;
			}

			default: {
				throw new Error(`Unsupported product type: ${product.type}`);
			}
		}
	}

	private async handleNormalProduct(product: Product): Promise<void> {
		if (product.available > 0) {
			await this.decreaseStock(product);
			return;
		}

		if (product.leadTime > 0) {
			await this.notifyDelay(product.leadTime, product);
		}
	}

	private async handleSeasonalProduct(product: Product): Promise<void> {
		const currentDate = new Date();

		if (
			product.available > 0
            && product.seasonStartDate! < currentDate
            && product.seasonEndDate! > currentDate
		) {
			await this.decreaseStock(product);
			return;
		}

		const restockDate = new Date(
			currentDate.getTime()
			+ (product.leadTime * MILLISECONDS_PER_DAY),
		);

		if (restockDate > product.seasonEndDate!) {
			this.ns.sendOutOfStockNotification(product.name);

			await this.db
				.update(products)
				.set({available: 0})
				.where(eq(products.id, product.id));

			return;
		}

		if (product.seasonStartDate! > currentDate) {
			this.ns.sendOutOfStockNotification(product.name);
			return;
		}

		await this.notifyDelay(product.leadTime, product);
	}

	private async handleExpiredProduct(product: Product): Promise<void> {
		const currentDate = new Date();

		if (product.expiryDate! <= currentDate) {
			this.ns.sendExpirationNotification(
				product.name,
				product.expiryDate!,
			);

			await this.db
				.update(products)
				.set({available: 0})
				.where(eq(products.id, product.id));

			return;
		}

		if (product.available > 0) {
			await this.decreaseStock(product);
		}
	}

	private async decreaseStock(product: Product): Promise<void> {
		await this.db
			.update(products)
			.set({available: product.available - 1})
			.where(eq(products.id, product.id));
	}
}
