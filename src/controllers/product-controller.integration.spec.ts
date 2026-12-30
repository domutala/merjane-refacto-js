
import {
	describe,
	it,
	expect,
	beforeEach,
	afterEach,
} from 'vitest';
import {type FastifyInstance} from 'fastify';
import supertest from 'supertest';
import {eq} from 'drizzle-orm';
import {type DeepMockProxy, mockDeep} from 'vitest-mock-extended';
import {asValue} from 'awilix';
import {type INotificationService} from '@/services/notifications.port.js';
import {
	type ProductInsert,
	products,
	orders,
	ordersToProducts,
} from '@/db/schema.js';
import {type Database} from '@/db/type.js';
import {buildFastify} from '@/fastify.js';

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

describe('MyController Integration Tests', () => {
	let fastify: FastifyInstance;
	let database: Database;
	let notificationServiceMock: DeepMockProxy<INotificationService>;

	beforeEach(async () => {
		notificationServiceMock = mockDeep<INotificationService>();

		fastify = await buildFastify();

		fastify.diContainer.register({
			ns: asValue(notificationServiceMock as INotificationService),
		});

		await fastify.ready();
		database = fastify.database;
	});

	afterEach(async () => {
		await fastify.close();
	});

	it('should process an order and update product stocks and notifications', async () => {
		// GIVEN
		const client = supertest(fastify.server);
		const allProducts = createProducts();

		const orderId = database.transaction(tx => {
			const productList = tx
				.insert(products)
				.values(allProducts)
				.returning({productId: products.id})
				.all();

			const order = tx
				.insert(orders)
				.values([{}])
				.returning({orderId: orders.id})
				.get();

			tx.insert(ordersToProducts)
				.values(
					productList.map(product => ({
						orderId: order.orderId,
						productId: product.productId,
					})),
				)
				.run();

			return order.orderId;
		});

		// WHEN
		const response = await client
			.post(`/orders/${orderId}/processOrder`)
			.expect(200)
			.expect('Content-Type', /application\/json/);

		// THEN
		expect(response.body).toEqual({orderId});

		const resultOrder = await database.query.orders.findFirst({
			where: eq(orders.id, orderId),
		});

		expect(resultOrder?.id).toBe(orderId);

		const resultProducts = await database.query.products.findMany();

		const productsByName = new Map(
			resultProducts.map(product => [product.name, product]),
		);

		// NORMAL: stock available
		expect(productsByName.get('USB Cable')?.available).toBe(29);

		// NORMAL: out of stock
		expect(productsByName.get('USB Dongle')?.available).toBe(0);

		// EXPIRABLE: not expired
		expect(productsByName.get('Butter')?.available).toBe(29);

		// EXPIRABLE: expired
		expect(productsByName.get('Milk')?.available).toBe(0);

		// SEASONAL: in season
		expect(productsByName.get('Watermelon')?.available).toBe(29);

		// SEASONAL: season has not started
		expect(productsByName.get('Grapes')?.available).toBe(30);

		// Delay notification
		expect(
			notificationServiceMock.sendDelayNotification,
		).toHaveBeenCalledWith(10, 'USB Dongle');

		// Seasonal unavailability notification
		expect(
			notificationServiceMock.sendOutOfStockNotification,
		).toHaveBeenCalledWith('Grapes');

		// Expiration notification
		expect(
			notificationServiceMock.sendExpirationNotification,
		).toHaveBeenCalledWith('Milk', expect.any(Date));

		expect(
			notificationServiceMock.sendDelayNotification,
		).toHaveBeenCalledTimes(1);

		expect(
			notificationServiceMock.sendOutOfStockNotification,
		).toHaveBeenCalledTimes(1);

		expect(
			notificationServiceMock.sendExpirationNotification,
		).toHaveBeenCalledTimes(1);
	});

	it('should return 404 when the order does not exist', async () => {
		// GIVEN
		const client = supertest(fastify.server);

		// WHEN / THEN
		await client
			.post('/orders/999999/processOrder')
			.expect(404);
	});

	function createProducts(): ProductInsert[] {
		const now = Date.now();

		return [
			{
				leadTime: 15,
				available: 30,
				type: 'NORMAL',
				name: 'USB Cable',
			},
			{
				leadTime: 10,
				available: 0,
				type: 'NORMAL',
				name: 'USB Dongle',
			},
			{
				leadTime: 15,
				available: 30,
				type: 'EXPIRABLE',
				name: 'Butter',
				expiryDate: new Date(now + (26 * MILLISECONDS_PER_DAY)),
			},
			{
				leadTime: 90,
				available: 6,
				type: 'EXPIRABLE',
				name: 'Milk',
				expiryDate: new Date(now - (2 * MILLISECONDS_PER_DAY)),
			},
			{
				leadTime: 15,
				available: 30,
				type: 'SEASONAL',
				name: 'Watermelon',
				seasonStartDate: new Date(now - (2 * MILLISECONDS_PER_DAY)),
				seasonEndDate: new Date(now + (58 * MILLISECONDS_PER_DAY)),
			},
			{
				leadTime: 15,
				available: 30,
				type: 'SEASONAL',
				name: 'Grapes',
				seasonStartDate: new Date(now + (180 * MILLISECONDS_PER_DAY)),
				seasonEndDate: new Date(now + (240 * MILLISECONDS_PER_DAY)),
			},
		];
	}
});
