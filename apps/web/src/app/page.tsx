import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ArrowRight, Tag, Shield, Zap, Users, Star } from 'lucide-react';

export default function HomePage() {
  return (
    <main className="min-h-screen">
      {/* Hero Section */}
      <section className="relative overflow-hidden bg-gradient-to-b from-primary/5 via-background to-background">
        <div className="mx-auto max-w-7xl px-4 py-24 sm:px-6 lg:px-8 lg:py-32">
          <div className="mx-auto max-w-3xl text-center">
            <div className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-sm font-medium text-primary mb-6">
              <Zap className="h-4 w-4" aria-hidden="true" />
              <span>India's First Peer-to-Peer Coupon Marketplace</span>
            </div>
            <h1 className="text-4xl font-bold tracking-tight text-foreground sm:text-5xl lg:text-6xl mb-6">
              Turn Unused Coupons into{' '}
              <span className="text-primary">Real Savings</span>
            </h1>
            <p className="text-lg text-muted-foreground mb-8 max-w-2xl mx-auto">
              Millions of coupons expire unused every year. PerkX lets you sell transferable coupons
              securely and buy verified discounts from trusted sellers.
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-4 mb-12">
              <Link href="/marketplace">
                <Button size="lg" className="gap-2 w-full sm:w-auto">
                  Browse Marketplace
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </Link>
              <Link href="/sell">
                <Button size="lg" variant="outline" className="w-full sm:w-auto">
                  Start Selling
                </Button>
              </Link>
            </div>
            <div className="flex items-center justify-center gap-8 text-sm text-muted-foreground">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Verified Listings</span>
              </div>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Trusted Sellers</span>
              </div>
              <div className="flex items-center gap-2">
                <Star className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>Real Savings</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section className="py-24 bg-background">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-16">
            <h2 className="text-3xl font-bold text-foreground sm:text-4xl mb-4">
              Built for Trust & Transparency
            </h2>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
              Every coupon is verified. Every transaction is protected. Every saving is real.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <FeatureCard
              icon={<Shield className="h-6 w-6" />}
              title="Verified Listings"
              description="Automated checks + manual review ensure only transferable, valid coupons are published."
            />
            <FeatureCard
              icon={<Tag className="h-6 w-6" />}
              title="Dynamic Pricing"
              description="Data-driven price suggestions based on brand demand, expiry, and restrictions."
            />
            <FeatureCard
              icon={<Zap className="h-6 w-6" />}
              title="Instant Delivery"
              description="Secure coupon code reveal after verified payment. No waiting, no risk."
            />
          </div>
        </div>
      </section>

      {/* How it Works */}
      <section className="py-24 bg-muted/50">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-16">
            <h2 className="text-3xl font-bold text-foreground sm:text-4xl mb-4">
              How PerkX Works
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            <StepCard
              step="01"
              title="List Your Coupon"
              description="Upload proof, set your price, and submit for verification. We handle the rest."
              icon={<Tag className="h-8 w-8" />}
            />
            <StepCard
              step="02"
              title="Verified & Published"
              description="Our team reviews each listing. Approved coupons appear in the marketplace instantly."
              icon={<Shield className="h-8 w-8" />}
            />
            <StepCard
              step="03"
              title="Earn & Save"
              description="Buyers get instant access after payment. Sellers receive payouts after delivery confirmation."
              icon={<ArrowRight className="h-8 w-8" />}
            />
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-24 bg-primary text-primary-foreground">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 text-center">
          <h2 className="text-3xl font-bold sm:text-4xl mb-4">
            Ready to Start Saving?
          </h2>
          <p className="text-primary-foreground/80 mb-8 text-lg">
            Join thousands of users turning unused coupons into real value.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <Link href="/marketplace">
              <Button size="lg" variant="secondary" className="w-full sm:w-auto gap-2">
                Explore Coupons
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link href="/auth/register">
              <Button size="lg" variant="outline" className="w-full sm:w-auto border-primary-foreground/30 hover:bg-primary-foreground/10">
                Create Free Account
              </Button>
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}

function FeatureCard({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <Card className="h-full border-border/50 hover:border-primary/30 transition-colors">
      <CardHeader>
        <div className="inline-flex items-center justify-center w-12 h-12 rounded-lg bg-primary/10 text-primary mb-4">
          {icon}
        </div>
        <CardTitle className="text-lg">{title}</CardTitle>
        <CardDescription className="text-base">{description}</CardDescription>
      </CardHeader>
    </Card>
  );
}

function StepCard({
  step,
  title,
  description,
  icon,
}: {
  step: string;
  title: string;
  description: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="relative">
      <div className="absolute -left-4 top-0 text-4xl font-bold text-primary/10">{step}</div>
      <Card className="h-full pl-8">
        <CardContent className="pt-6">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-xl bg-primary/10 text-primary mb-4">
            {icon}
          </div>
          <h3 className="text-xl font-semibold mb-2">{title}</h3>
          <p className="text-muted-foreground">{description}</p>
        </CardContent>
      </Card>
    </div>
  );
}