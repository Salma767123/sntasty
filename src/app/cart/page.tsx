import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import CartPageClient from "./CartPageClient";

export const metadata = {
  title: "Your Cart | Sai Nandhini",
  description: "Review the items in your cart before checkout.",
};

export default function CartPage() {
  return (
    <div className="flex flex-col min-h-screen">
      <Navbar />
      <main className="flex-grow pt-44 pb-20 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8">
        <CartPageClient />
      </main>
      <Footer />
    </div>
  );
}
