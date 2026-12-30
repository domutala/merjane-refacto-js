
import {
	describe,
	it,
	expect,
	beforeEach,
	afterEach,
} from 'vitest';
import {
	mockDeep,
	type DeepMockProxy,
} from 'vitest-mock-extended';
import {type INotificationService} from '../notifications.port.js';
import {
	createDatabaseMock,
	cleanUp,
} from '../../utils/test-utils/database-tools.js';
import {ProductService} from './product.service.js';
import {
	products,
	type Product,
} from '@/db/schema.js';
import {type Database} from '@/db/type.js';

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

describe('ProductService Tests', () => {
	let notificationServiceMock: DeepMockProxy<INotificationService>;
	let productService: ProductService;
	let databaseMock: Database;
	let databaseName: string;
	let closeDatabase: () => void;

	const createProduct = (
		overrides: Partial<Product> = {},
	): Product => ({
		id: 1,
		leadTime: 15,
		available: 5,
		type: 'NORMAL',
		name: 'RJ45 Cable',
		expiryDate: null,
		seasonStartDate: null,
		seasonEndDate: null,
		...overrides,
	});

	const saveProduct = async (product: Product): Promise<void> => {
		await databaseMock.insert(products).values(product);
	};

	const findProduct = async (id: number): Promise<Product | undefined> => (
		databaseMock.query.products.findFirst({
			where: (table, {eq}) => eq(table.id, id),
		})
	);

	beforeEach(async () => {
		({
			databaseMock,
			databaseName,
			close: closeDatabase,
		} = await createDatabaseMock());

		notificationServiceMock = mockDeep<INotificationService>();

		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		});
	});

	afterEach(async () => {
		closeDatabase();
		await cleanUp(databaseName);
	});

	describe('notifyDelay', () => {
		it('should update the lead time and send a delay notification', async () => {
			// GIVEN
			const product = createProduct({
				available: 0,
				leadTime: 15,
			});

			await saveProduct(product);

			// WHEN
			await productService.notifyDelay(20, product);

			// THEN
			const result = await findProduct(product.id);

			expect(result?.leadTime).toBe(20);
			expect(result?.available).toBe(0);

			expect(
				notificationServiceMock.sendDelayNotification,
			).toHaveBeenCalledWith(20, product.name);
		});
	});

	describe('processProduct - NORMAL', () => {
		it('should decrease stock when the product is available', async () => {
			// GIVEN
			const product = createProduct({
				available: 5,
			});

			await saveProduct(product);

			// WHEN
			await productService.processProduct(product);

			// THEN
			const result = await findProduct(product.id);

			expect(result?.available).toBe(4);
			expect(
				notificationServiceMock.sendDelayNotification,
			).not.toHaveBeenCalled();
		});

		it('should send a delay notification when the product is out of stock', async () => {
			// GIVEN
			const product = createProduct({
				available: 0,
				leadTime: 15,
			});

			await saveProduct(product);

			// WHEN
			await productService.processProduct(product);

			// THEN
			const result = await findProduct(product.id);

			expect(result?.available).toBe(0);
			expect(
				notificationServiceMock.sendDelayNotification,
			).toHaveBeenCalledWith(product.leadTime, product.name);
		});
	});

	describe('processProduct - SEASONAL', () => {
		it('should decrease stock when the product is in season', async () => {
			// GIVEN
			const now = Date.now();

			const product = createProduct({
				type: 'SEASONAL',
				available: 5,
				seasonStartDate: new Date(now - MILLISECONDS_PER_DAY),
				seasonEndDate: new Date(now + MILLISECONDS_PER_DAY),
			});

			await saveProduct(product);

			// WHEN
			await productService.processProduct(product);

			// THEN
			const result = await findProduct(product.id);

			expect(result?.available).toBe(4);
			expect(
				notificationServiceMock.sendOutOfStockNotification,
			).not.toHaveBeenCalled();
		});

		it('should notify when the season has not started yet', async () => {
			// GIVEN
			const now = Date.now();

			const product = createProduct({
				type: 'SEASONAL',
				available: 0,
				seasonStartDate: new Date(now + (5 * MILLISECONDS_PER_DAY)),
				seasonEndDate: new Date(now + (30 * MILLISECONDS_PER_DAY)),
			});

			await saveProduct(product);

			// WHEN
			await productService.processProduct(product);

			// THEN
			const result = await findProduct(product.id);

			expect(result?.available).toBe(0);
			expect(
				notificationServiceMock.sendOutOfStockNotification,
			).toHaveBeenCalledWith(product.name);
		});

		it('should mark the product unavailable when restocking exceeds the season end', async () => {
			// GIVEN
			const now = Date.now();

			const product = createProduct({
				type: 'SEASONAL',
				available: 0,
				leadTime: 15,
				seasonStartDate: new Date(now - MILLISECONDS_PER_DAY),
				seasonEndDate: new Date(now + (5 * MILLISECONDS_PER_DAY)),
			});

			await saveProduct(product);

			// WHEN
			await productService.processProduct(product);

			// THEN
			const result = await findProduct(product.id);

			expect(result?.available).toBe(0);
			expect(
				notificationServiceMock.sendOutOfStockNotification,
			).toHaveBeenCalledWith(product.name);

			expect(
				notificationServiceMock.sendDelayNotification,
			).not.toHaveBeenCalled();
		});
	});

	describe('processProduct - EXPIRABLE', () => {
		it('should decrease stock when the product has not expired', async () => {
			// GIVEN
			const product = createProduct({
				type: 'EXPIRABLE',
				available: 5,
				expiryDate: new Date(Date.now() + MILLISECONDS_PER_DAY),
			});

			await saveProduct(product);

			// WHEN
			await productService.processProduct(product);

			// THEN
			const result = await findProduct(product.id);

			expect(result?.available).toBe(4);
			expect(
				notificationServiceMock.sendExpirationNotification,
			).not.toHaveBeenCalled();
		});

		it('should mark the product unavailable and send a notification when it has expired', async () => {
			// GIVEN
			const expiryDate = new Date(Date.now() - MILLISECONDS_PER_DAY);

			const product = createProduct({
				type: 'EXPIRABLE',
				available: 5,
				expiryDate,
			});

			await saveProduct(product);

			// WHEN
			await productService.processProduct(product);

			// THEN
			const result = await findProduct(product.id);

			expect(result?.available).toBe(0);

			expect(
				notificationServiceMock.sendExpirationNotification,
			).toHaveBeenCalledWith(product.name, expiryDate);
		});
	});

	describe('processProduct - unsupported type', () => {
		it('should throw an error for an unsupported product type', async () => {
			// GIVEN
			const product = createProduct({
				type: 'UNKNOWN',
			});

			// WHEN / THEN
			await expect(
				productService.processProduct(product),
			).rejects.toThrow('Unsupported product type: UNKNOWN');
		});
	});
});
