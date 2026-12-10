ALTER TABLE "Product"
  ADD CONSTRAINT "Product_pricePerUnitKobo_positive" CHECK ("pricePerUnitKobo" > 0),
  ADD CONSTRAINT "Product_minimumOrderQuantity_positive" CHECK ("minimumOrderQuantity" > 0),
  ADD CONSTRAINT "Product_stockOnHand_nonnegative" CHECK ("stockOnHand" >= 0),
  ADD CONSTRAINT "Product_stockReserved_nonnegative" CHECK ("stockReserved" >= 0),
  ADD CONSTRAINT "Product_stockReserved_lte_stockOnHand" CHECK ("stockReserved" <= "stockOnHand"),
  ADD CONSTRAINT "Product_bestBefore_after_harvest" CHECK ("bestBeforeDate" IS NULL OR "harvestDate" IS NULL OR "bestBeforeDate" >= "harvestDate"),
  ADD CONSTRAINT "Product_season_end_after_start" CHECK ("seasonEndsAt" IS NULL OR "seasonStartsAt" IS NULL OR "seasonEndsAt" >= "seasonStartsAt");

ALTER TABLE "SellerPayoutAccount"
  ADD CONSTRAINT "SellerPayoutAccount_encryptionKeyVersion_positive" CHECK ("encryptionKeyVersion" > 0),
  ADD CONSTRAINT "SellerPayoutAccount_ciphertext_nonempty" CHECK (octet_length("accountNumberCiphertext") > 0);

ALTER TABLE "Address"
  ADD CONSTRAINT "Address_latitude_valid" CHECK ("latitude" IS NULL OR "latitude" BETWEEN -90 AND 90),
  ADD CONSTRAINT "Address_longitude_valid" CHECK ("longitude" IS NULL OR "longitude" BETWEEN -180 AND 180);

ALTER TABLE "InventoryMovement"
  ADD CONSTRAINT "InventoryMovement_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "CartItem"
  ADD CONSTRAINT "CartItem_quantity_positive" CHECK ("quantity" > 0);

ALTER TABLE "OrderGroup"
  ADD CONSTRAINT "OrderGroup_money_nonnegative" CHECK (
    "subtotalKobo" >= 0
    AND "deliveryFeeKobo" >= 0
    AND "totalKobo" >= 0
    AND "walletAmountKobo" >= 0
    AND "cardAmountKobo" >= 0
  ),
  ADD CONSTRAINT "OrderGroup_total_matches_components" CHECK ("totalKobo" = "subtotalKobo" + "deliveryFeeKobo"),
  ADD CONSTRAINT "OrderGroup_payment_split_matches_total" CHECK ("walletAmountKobo" + "cardAmountKobo" = "totalKobo");

ALTER TABLE "Order"
  ADD CONSTRAINT "Order_money_nonnegative" CHECK ("subtotalKobo" >= 0 AND "deliveryFeeKobo" >= 0 AND "totalKobo" >= 0),
  ADD CONSTRAINT "Order_total_matches_components" CHECK ("totalKobo" = "subtotalKobo" + "deliveryFeeKobo");

ALTER TABLE "OrderItem"
  ADD CONSTRAINT "OrderItem_unitPriceKobo_nonnegative" CHECK ("unitPriceKobo" >= 0),
  ADD CONSTRAINT "OrderItem_quantity_positive" CHECK ("quantity" > 0),
  ADD CONSTRAINT "OrderItem_fulfilledQuantity_nonnegative" CHECK ("fulfilledQuantity" >= 0),
  ADD CONSTRAINT "OrderItem_cancelledQuantity_nonnegative" CHECK ("cancelledQuantity" >= 0),
  ADD CONSTRAINT "OrderItem_quantities_within_ordered_quantity" CHECK (
    "fulfilledQuantity" + "cancelledQuantity" <= "quantity"
  ),
  ADD CONSTRAINT "OrderItem_lineTotalKobo_nonnegative" CHECK ("lineTotalKobo" >= 0);

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_amountKobo_positive" CHECK ("amountKobo" > 0);

ALTER TABLE "Refund"
  ADD CONSTRAINT "Refund_amountKobo_positive" CHECK ("amountKobo" > 0);

ALTER TABLE "Wallet"
  ADD CONSTRAINT "Wallet_balanceKobo_nonnegative" CHECK ("balanceKobo" >= 0);

ALTER TABLE "WalletEntry"
  ADD CONSTRAINT "WalletEntry_amountKobo_positive" CHECK ("amountKobo" > 0),
  ADD CONSTRAINT "WalletEntry_balanceAfterKobo_nonnegative" CHECK ("balanceAfterKobo" >= 0),
  ADD CONSTRAINT "WalletEntry_admin_adjustment_requires_admin_and_reason" CHECK (
    "reason" <> 'ADMIN_ADJUSTMENT'
    OR ("adminUserId" IS NOT NULL AND NULLIF(BTRIM("note"), '') IS NOT NULL)
  ),
  ADD CONSTRAINT "WalletEntry_only_checkout_can_debit" CHECK (
    "reason" = 'ADMIN_ADJUSTMENT'
    OR ("reason" = 'CHECKOUT_PAYMENT' AND "type" = 'DEBIT')
    OR ("reason" <> 'CHECKOUT_PAYMENT' AND "type" = 'CREDIT')
  );

ALTER TABLE "DeliveryZone"
  ADD CONSTRAINT "DeliveryZone_baseFeeKobo_nonnegative" CHECK ("baseFeeKobo" >= 0);

ALTER TABLE "SellerDeliveryZone"
  ADD CONSTRAINT "SellerDeliveryZone_deliveryFeeKobo_nonnegative" CHECK (
    "deliveryFeeKobo" IS NULL OR "deliveryFeeKobo" >= 0
  );

ALTER TABLE "Delivery"
  ADD CONSTRAINT "Delivery_feeKobo_nonnegative" CHECK ("feeKobo" >= 0);

CREATE UNIQUE INDEX "Address_one_default_per_user_key"
  ON "Address" ("userId")
  WHERE "isDefault" = true;

CREATE UNIQUE INDEX "Cart_one_active_per_user_key"
  ON "Cart" ("userId")
  WHERE "status" = 'ACTIVE';

CREATE UNIQUE INDEX "SellerPayoutAccount_one_primary_per_seller_key"
  ON "SellerPayoutAccount" ("sellerId")
  WHERE "isPrimary" = true AND "deletedAt" IS NULL;

CREATE OR REPLACE FUNCTION public.reject_immutable_row_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Rows in % are immutable', TG_TABLE_NAME
    USING ERRCODE = '55000';
  RETURN OLD;
END;
$$;

CREATE TRIGGER "WalletEntry_immutable"
  BEFORE UPDATE OR DELETE ON "WalletEntry"
  FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_row_mutation();

CREATE TRIGGER "InventoryMovement_immutable"
  BEFORE UPDATE OR DELETE ON "InventoryMovement"
  FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_row_mutation();

CREATE TRIGGER "OrderStatusEvent_immutable"
  BEFORE UPDATE OR DELETE ON "OrderStatusEvent"
  FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_row_mutation();

CREATE TRIGGER "DeliveryEvent_immutable"
  BEFORE UPDATE OR DELETE ON "DeliveryEvent"
  FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_row_mutation();

CREATE TRIGGER "AdminAuditLog_immutable"
  BEFORE UPDATE OR DELETE ON "AdminAuditLog"
  FOR EACH ROW EXECUTE FUNCTION public.reject_immutable_row_mutation();

ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserRoleAssignment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Address" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Seller" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SellerPayoutAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Category" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Product" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProductImage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InventoryMovement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Cart" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CartItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrderGroup" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Order" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrderItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrderStatusEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Refund" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Wallet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WalletEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DeliveryZone" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SellerDeliveryZone" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Delivery" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DeliveryEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AdminAuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FeatureFlag" ENABLE ROW LEVEL SECURITY;
