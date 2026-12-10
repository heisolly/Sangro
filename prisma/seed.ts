import {
  InventoryMovementType,
  ProductStatus,
  ProductUnit,
  SellerStatus,
  UserRole,
} from "../server/src/generated/prisma/client";
import { prisma } from "../server/src/platform/prisma";

async function seed(): Promise<void> {
  const admin = await prisma.user.upsert({
    where: { email: "admin@sangro.example" },
    update: { firstName: "Sangro", lastName: "Admin" },
    create: {
      supabaseAuthId: "00000000-0000-4000-8000-000000000001",
      email: "admin@sangro.example",
      firstName: "Sangro",
      lastName: "Admin",
    },
  });

  await prisma.userRoleAssignment.upsert({
    where: { userId_role: { userId: admin.id, role: UserRole.ADMIN } },
    update: {},
    create: { userId: admin.id, role: UserRole.ADMIN },
  });

  const sellers = await Promise.all([
    prisma.user.upsert({
      where: { email: "farmer@sangro.example" },
      update: { firstName: "Amina", lastName: "Bello" },
      create: {
        supabaseAuthId: "00000000-0000-4000-8000-000000000002",
        email: "farmer@sangro.example",
        firstName: "Amina",
        lastName: "Bello",
      },
    }),
    prisma.user.upsert({
      where: { email: "seeds@sangro.example" },
      update: { firstName: "Chinedu", lastName: "Okafor" },
      create: {
        supabaseAuthId: "00000000-0000-4000-8000-000000000003",
        email: "seeds@sangro.example",
        firstName: "Chinedu",
        lastName: "Okafor",
      },
    }),
  ]);

  for (const sellerUser of sellers) {
    await prisma.userRoleAssignment.upsert({
      where: { userId_role: { userId: sellerUser.id, role: UserRole.SELLER } },
      update: {},
      create: { userId: sellerUser.id, role: UserRole.SELLER },
    });
  }

  const addresses = await Promise.all([
    prisma.address.upsert({
      where: { id: "00000000-0000-4000-8000-000000000101" },
      update: { userId: sellers[0].id },
      create: {
        id: "00000000-0000-4000-8000-000000000101",
        userId: sellers[0].id,
        label: "Farm pickup",
        recipient: "Amina Bello",
        phone: "+2348000000101",
        addressLine1: "Farm access road",
        city: "Iseyin",
        lga: "Iseyin",
        state: "Oyo",
        isDefault: true,
      },
    }),
    prisma.address.upsert({
      where: { id: "00000000-0000-4000-8000-000000000102" },
      update: { userId: sellers[1].id },
      create: {
        id: "00000000-0000-4000-8000-000000000102",
        userId: sellers[1].id,
        label: "Collection point",
        recipient: "Chinedu Okafor",
        phone: "+2348000000102",
        addressLine1: "Seed warehouse road",
        city: "Ibadan",
        lga: "Ibadan North",
        state: "Oyo",
        isDefault: true,
      },
    }),
  ]);

  const sellerRecords = await Promise.all([
    prisma.seller.upsert({
      where: { userId: sellers[0].id },
      update: {
        farmName: "Bello Family Farm",
        status: SellerStatus.APPROVED,
        farmGatePickup: true,
        pickupAddressId: addresses[0].id,
        approvedByUserId: admin.id,
      },
      create: {
        userId: sellers[0].id,
        farmName: "Bello Family Farm",
        status: SellerStatus.APPROVED,
        farmGatePickup: true,
        pickupAddressId: addresses[0].id,
        approvedAt: new Date("2026-01-15T12:00:00.000Z"),
        approvedByUserId: admin.id,
      },
    }),
    prisma.seller.upsert({
      where: { userId: sellers[1].id },
      update: {
        businessName: "Green Harvest Seeds",
        status: SellerStatus.APPROVED,
        pickupAddressId: addresses[1].id,
        approvedByUserId: admin.id,
      },
      create: {
        userId: sellers[1].id,
        businessName: "Green Harvest Seeds",
        status: SellerStatus.APPROVED,
        pickupAddressId: addresses[1].id,
        approvedAt: new Date("2026-01-15T12:00:00.000Z"),
        approvedByUserId: admin.id,
      },
    }),
  ]);

  const categories = await Promise.all([
    prisma.category.upsert({
      where: { slug: "grains" },
      update: {
        name: "Grains & Tubers",
        isActive: true,
        sortOrder: 3,
      },
      create: {
        name: "Grains & Tubers",
        slug: "grains",
        description: "Grain and pulse crops.",
        attributeSchema: { moisturePercent: "number" },
        sortOrder: 3,
      },
    }),
    prisma.category.upsert({
      where: { slug: "seeds" },
      update: {
        name: "Seeds & Inputs",
        isActive: true,
        sortOrder: 5,
      },
      create: {
        name: "Seeds & Inputs",
        slug: "seeds",
        description: "Planting seeds and seedlings.",
        attributeSchema: { germinationRatePercent: "number" },
        sortOrder: 5,
      },
    }),
    prisma.category.upsert({
      where: { slug: "livestock" },
      update: { name: "Livestock", isActive: true, sortOrder: 4 },
      create: {
        name: "Livestock",
        slug: "livestock",
        description: "Farm animals and livestock products.",
        attributeSchema: { breed: "string", ageMonths: "number" },
        sortOrder: 4,
      },
    }),
    prisma.category.upsert({
      where: { slug: "vegetables" },
      update: {
        name: "Vegetables",
        isActive: true,
        sortOrder: 1,
      },
      create: {
        name: "Vegetables",
        slug: "vegetables",
        description: "Fresh vegetables and greens.",
        sortOrder: 1,
      },
    }),
    prisma.category.upsert({
      where: { slug: "fruits" },
      update: {
        name: "Fruits",
        isActive: true,
        sortOrder: 2,
      },
      create: {
        name: "Fruits",
        slug: "fruits",
        description: "Fresh seasonal fruits.",
        sortOrder: 2,
      },
    }),
  ]);

  const zones = await Promise.all([
    prisma.deliveryZone.upsert({
      where: { slug: "ibadan-north" },
      update: {
        name: "Ibadan North",
        state: "Oyo",
        lga: "Ibadan North",
        isActive: true,
      },
      create: {
        slug: "ibadan-north",
        name: "Ibadan North",
        state: "Oyo",
        lga: "Ibadan North",
        baseFeeKobo: BigInt(150000),
      },
    }),
    prisma.deliveryZone.upsert({
      where: { slug: "lagos-mainland" },
      update: {
        name: "Lagos Mainland",
        state: "Lagos",
        lga: "Lagos Mainland",
        isActive: true,
      },
      create: {
        slug: "lagos-mainland",
        name: "Lagos Mainland",
        state: "Lagos",
        lga: "Lagos Mainland",
        baseFeeKobo: BigInt(250000),
      },
    }),
    prisma.deliveryZone.upsert({
      where: { slug: "ilorin-west" },
      update: {
        name: "Ilorin West",
        state: "Kwara",
        lga: "Ilorin West",
        isActive: true,
      },
      create: {
        slug: "ilorin-west",
        name: "Ilorin West",
        state: "Kwara",
        lga: "Ilorin West",
        baseFeeKobo: BigInt(200000),
      },
    }),
  ]);

  await Promise.all([
    prisma.sellerDeliveryZone.upsert({
      where: {
        sellerId_zoneId: { sellerId: sellerRecords[0].id, zoneId: zones[0].id },
      },
      update: { isActive: true },
      create: {
        sellerId: sellerRecords[0].id,
        zoneId: zones[0].id,
        deliveryFeeKobo: BigInt(150000),
      },
    }),
    prisma.sellerDeliveryZone.upsert({
      where: {
        sellerId_zoneId: { sellerId: sellerRecords[1].id, zoneId: zones[1].id },
      },
      update: { isActive: true },
      create: {
        sellerId: sellerRecords[1].id,
        zoneId: zones[1].id,
        deliveryFeeKobo: BigInt(250000),
      },
    }),
  ]);

  const products = [
    {
      slug: "white-maize-grain",
      name: "White maize grain",
      sellerId: sellerRecords[0].id,
      categoryId: categories[0].id,
      unit: ProductUnit.KG,
      pricePerUnitKobo: BigInt(120000),
      initialStock: "500.000",
      minimumOrderQuantity: "5.000",
      attributes: { moisturePercent: 12 },
      reference: "dev-seed:stock:white-maize-grain",
    },
    {
      slug: "brown-cowpea",
      name: "Brown cowpea",
      sellerId: sellerRecords[0].id,
      categoryId: categories[0].id,
      unit: ProductUnit.KG,
      pricePerUnitKobo: BigInt(180000),
      initialStock: "200.000",
      minimumOrderQuantity: "2.000",
      attributes: { moisturePercent: 10 },
      reference: "dev-seed:stock:brown-cowpea",
    },
    {
      slug: "open-pollinated-maize-seeds",
      name: "Open-pollinated maize seeds",
      sellerId: sellerRecords[1].id,
      categoryId: categories[1].id,
      unit: ProductUnit.BAG,
      pricePerUnitKobo: BigInt(850000),
      initialStock: "80.000",
      minimumOrderQuantity: "1.000",
      attributes: { germinationRatePercent: 92 },
      reference: "dev-seed:stock:open-pollinated-maize-seeds",
    },
  ];

  for (const productData of products) {
    const product = await prisma.product.upsert({
      where: { slug: productData.slug },
      update: {
        name: productData.name,
        categoryId: productData.categoryId,
        pricePerUnitKobo: productData.pricePerUnitKobo,
        minimumOrderQuantity: productData.minimumOrderQuantity,
        attributes: productData.attributes,
        status: ProductStatus.APPROVED,
        deletedAt: null,
      },
      create: {
        slug: productData.slug,
        name: productData.name,
        sellerId: productData.sellerId,
        categoryId: productData.categoryId,
        unit: productData.unit,
        pricePerUnitKobo: productData.pricePerUnitKobo,
        minimumOrderQuantity: productData.minimumOrderQuantity,
        stockOnHand: productData.initialStock,
        attributes: productData.attributes,
        status: ProductStatus.APPROVED,
      },
    });

    await prisma.inventoryMovement.upsert({
      where: { reference: productData.reference },
      update: {},
      create: {
        productId: product.id,
        movementType: InventoryMovementType.STOCK_RECEIVED,
        quantity: productData.initialStock,
        reference: productData.reference,
        reason: "Initial development seed stock.",
      },
    });
  }

  console.info("Development seed completed.");
}

seed()
  .catch((error: unknown) => {
    console.error("Development seed failed.", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
