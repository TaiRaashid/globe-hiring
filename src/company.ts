export interface Company {
  id: string;
  name: string;
  website: string;
  description: string;
  industry: string;
  city: string;
  region: string;
  country: string;
  address: string;
  longitude: number;
  latitude: number;
  sources: string[];
  verified: string;
  precision: "city" | "address";
  founded?: number;
  founders?: string[];
  linkedin?: string;
  subindustry?: string;
  businessModel?: string;
  teamSize?: string;
  fundingStage?: string;
  totalFunding?: string;
  valuation?: string;
  logo?: string;
}
