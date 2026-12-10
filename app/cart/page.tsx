import type { Metadata } from "next";
import Storefront from "../storefront";

export const metadata: Metadata = {
  title: "Your cart | Sangro",
};

export default function CartPage() {
  return <Storefront headerOnly initialCartOpen />;
}
