import crypto from "crypto";
import { Router } from "express";
import Stripe from "stripe";
import { client, carts, products, stores, orders, oid, fail } from "./db.js";
import { guard } from "./auth.js";

const router = Router();
const stripe = () => new Stripe(process.env.STRIPE_SECRET_KEY);
const flow = [
  "Pending",
  "Confirmed",
  "Processing",
  "Ready for Delivery",
  "Out for Delivery",
  "Delivered",
];

const readCart = async (userId) => {
  const cart = await carts.findOne({ userId });
  const list = cart?.items || [];
  const found = await products
    .find({ _id: { $in: list.map((i) => i.productId) } })
    .toArray();
  return list.flatMap((i) => {
    const product = found.find((p) => p._id.equals(i.productId));
    return product ? [{ ...product, quantity: i.quantity }] : [];
  });
};

const cancel = (filter) =>
  client.withSession((session) =>
    session.withTransaction(async () => {
      const list = await orders
        .find({ ...filter, status: { $ne: "Cancelled" } }, { session })
        .toArray();
      for (const order of list) {
        await orders.updateOne(
          { _id: order._id },
          { $set: { status: "Cancelled" } },
          { session },
        );
        for (const i of order.items)
          await products.updateOne(
            { _id: i.productId },
            { $inc: { stock: i.quantity } },
            { session },
          );
      }
    }),
  );

const release = async (sessionId) => {
  const checkout = await stripe().checkout.sessions.retrieve(sessionId);
  if (checkout.payment_status === "paid")
    throw fail(400, "This order is already paid");
  if (checkout.status === "open")
    await stripe().checkout.sessions.expire(sessionId);
  await cancel({ sessionId });
};

router.get("/cart", guard("customer"), async (req, res) =>
  res.json(await readCart(req.user._id)),
);

router.put("/cart/:id", guard("customer"), async (req, res) => {
  const userId = req.user._id;
  const productId = oid(req.params.id);
  const quantity = Number(req.body?.quantity);
  if (!Number.isInteger(quantity) || quantity < 0)
    throw fail(400, "Invalid quantity");
  if (quantity) {
    const product = await products.findOne({ _id: productId });
    if (!product || product.stock < quantity)
      throw fail(400, "Not enough stock");
  }
  await carts.updateOne(
    { userId },
    { $pull: { items: { productId } } },
    { upsert: true },
  );
  if (quantity)
    await carts.updateOne(
      { userId },
      { $push: { items: { productId, quantity } } },
    );
  res.json(await readCart(userId));
});

router.post("/checkout", guard("customer"), async (req, res) => {
  const { name, phone, address, method } = req.body || {};
  if (!name || !phone || !address)
    throw fail(400, "Delivery information is required");
  const online = method === "stripe";
  const items = await readCart(req.user._id);
  if (!items.length) throw fail(400, "Your cart is empty");
  const groups = Object.values(Object.groupBy(items, (i) => String(i.storeId)));
  const docs = groups.map((group) => {
    const subtotal = group.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const payable = group.reduce(
      (sum, i) => sum + i.finalPrice * i.quantity,
      0,
    );
    const deliveryCharge = payable >= 1000 ? 0 : 60;
    return {
      orderNumber: `GB-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
      userId: req.user._id,
      customerName: name,
      phone,
      address,
      storeId: group[0].storeId,
      storeName: group[0].storeName,
      items: group.map((i) => ({
        productId: i._id,
        name: i.name,
        image: i.image,
        price: i.finalPrice,
        quantity: i.quantity,
      })),
      subtotal,
      discount: subtotal - payable,
      deliveryCharge,
      total: payable + deliveryCharge,
      method: online ? "stripe" : "cod",
      paymentStatus: "Unpaid",
      status: "Pending",
      createdAt: new Date(),
    };
  });
  await client.withSession((session) =>
    session.withTransaction(async () => {
      for (const i of items) {
        const result = await products.updateOne(
          { _id: i._id, stock: { $gte: i.quantity } },
          { $inc: { stock: -i.quantity } },
          { session },
        );
        if (!result.modifiedCount) throw fail(400, `${i.name} is out of stock`);
      }
      await orders.insertMany(docs, { session });
    }),
  );
  if (!online) {
    await carts.deleteOne({ userId: req.user._id });
    return res.status(201).json({ message: "Order placed" });
  }
  const ids = docs.map((d) => d._id);
  const site = process.env.CLIENT_URL.split(",")[0];
  try {
    const checkout = await stripe().checkout.sessions.create({
      mode: "payment",
      customer_email: req.user.email,
      line_items: docs.map((d) => ({
        quantity: 1,
        price_data: {
          currency: "bdt",
          unit_amount: Math.round(d.total * 100),
          product_data: { name: `${d.storeName} (${d.orderNumber})` },
        },
      })),
      success_url: `${site}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site}/cancel?orders=${ids.join(",")}`,
    });
    await orders.updateMany(
      { _id: { $in: ids } },
      { $set: { sessionId: checkout.id } },
    );
    res.status(201).json({ url: checkout.url });
  } catch (error) {
    await cancel({ _id: { $in: ids } });
    console.error(error);
    throw fail(502, "Payment could not be started");
  }
});

router.post("/payment/verify", guard("customer"), async (req, res) => {
  const filter = {
    sessionId: String(req.body?.sessionId),
    userId: req.user._id,
  };
  if (!(await orders.findOne(filter))) throw fail(404, "Order not found");
  const checkout = await stripe().checkout.sessions.retrieve(filter.sessionId);
  if (checkout.payment_status !== "paid")
    throw fail(400, "Payment not completed");
  const result = await orders.updateMany(
    { ...filter, paymentStatus: "Unpaid" },
    {
      $set: {
        paymentStatus: "Paid",
        transactionId: checkout.payment_intent,
        paidAt: new Date(),
      },
    },
  );
  if (result.modifiedCount) await carts.deleteOne({ userId: req.user._id });
  res.json({ message: "Payment successful" });
});

router.get("/orders", guard(), async (req, res) => {
  const { role, _id } = req.user;
  let filter = { userId: _id };
  if (role === "admin") filter = {};
  if (role === "manager") {
    const store = await stores.findOne({ managerId: _id });
    filter = {
      storeId: store?._id ?? null,
      $or: [{ method: "cod" }, { paymentStatus: "Paid" }],
    };
  }
  if (req.query.payment) filter.paymentStatus = String(req.query.payment);
  res.json(await orders.find(filter).sort({ createdAt: -1 }).toArray());
});

router.patch("/orders/:id/cancel", guard("customer"), async (req, res) => {
  const order = await orders.findOne({
    _id: oid(req.params.id),
    userId: req.user._id,
  });
  if (!order) throw fail(404, "Order not found");
  if (order.status !== "Pending" || order.paymentStatus === "Paid")
    throw fail(400, "This order cannot be cancelled");
  if (order.sessionId) await release(order.sessionId);
  else await cancel({ _id: order._id });
  res.json({ message: "Order cancelled" });
});

router.patch("/orders/:id/status", guard("manager"), async (req, res) => {
  const status = req.body?.status;
  const store = await stores.findOne({ managerId: req.user._id });
  const order = await orders.findOne({
    _id: oid(req.params.id),
    storeId: store?._id ?? null,
  });
  if (!order) throw fail(404, "Order not found");
  if (["Delivered", "Cancelled"].includes(order.status))
    throw fail(400, "This order is already closed");
  if (order.method === "stripe" && order.paymentStatus !== "Paid")
    throw fail(400, "Payment is pending");
  if (status === "Cancelled") {
    if (order.paymentStatus === "Paid")
      throw fail(400, "Paid orders cannot be cancelled");
    await cancel({ _id: order._id });
  } else {
    if (flow.indexOf(status) <= flow.indexOf(order.status))
      throw fail(400, "Invalid status");
    const paid =
      status === "Delivered" && order.method === "cod"
        ? {
            paymentStatus: "Paid",
            transactionId: `COD-${order.orderNumber}`,
            paidAt: new Date(),
          }
        : {};
    await orders.updateOne({ _id: order._id }, { $set: { status, ...paid } });
  }
  res.json({ message: "Status updated" });
});

export default router;
