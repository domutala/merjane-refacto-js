
import {eq} from 'drizzle-orm';
import fastifyPlugin from 'fastify-plugin';
import {
	serializerCompiler,
	validatorCompiler,
	type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import {z} from 'zod';
import {orders} from '@/db/schema.js';

export const myController = fastifyPlugin(async server => {
	server.setValidatorCompiler(validatorCompiler);
	server.setSerializerCompiler(serializerCompiler);

	server.withTypeProvider<ZodTypeProvider>().post(
		'/orders/:orderId/processOrder',
		{
			schema: {
				params: z.object({
					orderId: z.coerce.number(),
				}),
			},
		},
		async (request, reply) => {
			const database = server.diContainer.resolve('db');
			const productService = server.diContainer.resolve('ps');

			const order = await database.query.orders.findFirst({
				where: eq(orders.id, request.params.orderId),
				with: {
					products: {
						columns: {},
						with: {
							product: true,
						},
					},
				},
			});

			if (!order) {
				return reply.code(404).send({
					message: 'Order not found',
				});
			}

			for (const {product} of order.products) {
				// eslint-disable-next-line no-await-in-loop
				await productService.processProduct(product);
			}

			return reply.send({
				orderId: order.id,
			});
		},
	);
});
