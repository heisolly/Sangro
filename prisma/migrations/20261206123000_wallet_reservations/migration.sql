CREATE TYPE "WalletReservationStatus" AS ENUM ('ACTIVE', 'CONSUMED', 'RELEASED');

CREATE TABLE "WalletReservation" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "orderGroupId" UUID NOT NULL,
  "amountKobo" BIGINT NOT NULL,
  "status" "WalletReservationStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "WalletReservation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WalletReservation_amountKobo_positive" CHECK ("amountKobo" > 0),
  CONSTRAINT "WalletReservation_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "WalletReservation_orderGroupId_fkey" FOREIGN KEY ("orderGroupId")
    REFERENCES "OrderGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "WalletReservation_orderGroupId_key"
  ON "WalletReservation"("orderGroupId");
CREATE INDEX "WalletReservation_userId_status_idx"
  ON "WalletReservation"("userId", "status");

ALTER TABLE "WalletReservation" ENABLE ROW LEVEL SECURITY;
