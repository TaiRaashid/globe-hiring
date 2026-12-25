import type { Company } from "../../company";
export type GlobeProps = {
  companies: Company[];
  active: Company | null;
  place: string;
  revision: number;
  onPick: (id: string) => void;
};
