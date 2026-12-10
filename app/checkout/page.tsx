import type { Metadata } from "next";
import Storefront from "../storefront";

export const metadata: Metadata = {
  title: "Checkout | Sangro",
};

export default function CheckoutPage() {
  return <Storefront headerOnly initialCartOpen initialCheckoutOpen />;
}
