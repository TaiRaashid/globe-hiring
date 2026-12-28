import type { Company } from "./company";

// Original skyline illustrations, drawn on the same 120 × 56 grid.
const cities = [
  {
    name: "Bengaluru",
    country: "India",
    sky: "#ffc17d",
    ink: "#85394a",
    path: "M0 53V42h10V35h6v7h6V30h5v-5q3-8 6 0v5h6v-4h12v-6h3q0-8 6-12 6 4 6 12h3v6h12v4h6v-5q3-8 6 0v5h5v12h10v-8h6v8h6v14H0Z M60 9V3 M53 20h14 M28 32h64 M26 36h68 M46 40h28 M33 40v9m6-9v9m12-6v6m6-6v6m6-6v6m6-6v6m12-9v9m6-9v9",
  },
  {
    name: "San Francisco",
    country: "United States",
    sky: "#94d6ff",
    ink: "#154c78",
    path: "M0 48L120 36 M0 51L120 39 M29 55V11h3v44M39 55V11h3v44 M32 15h7m-7 6h7m-7 6h7m-7 6h7m-7 6h7 M90 47V21h2v26m4 0V21h2v26m-6-23h4m-4 5h4m-4 5h4 M0 39Q18 34 30 12 M41 12Q66 56 91 22M97 22q9 11 23 13 M7 37v10m7-15v14m7-21v20m29-19v17m8-10v9m8-6v5m8-6v5m8-9v8m23-10v8m8-4v4 M0 55h22m26-5h27m-7 4h40m-5-8h17",
  },
  {
    name: "Paris",
    country: "France",
    sky: "#dfbdff",
    ink: "#5a427f",
    path: "M0 54V42h9v-7l5-5 5 5v6h6v-5h10v10h7M78 46h10V35h6v-8h5v8h6v6h7v-5h8 M59 11Q56 39 38 54h9Q60 36 73 54h9Q64 39 61 11Z M60 11V3 M56 13h8m-13 16h18m-23 10h28m-21-9 13 9m1-9-13 9 M0 55h120",
  },
];
export default function CityTrips({
  companies,
  visit,
}: {
  companies: Company[];
  visit: (place: string) => void;
}) {
  return (
    <div className="trips">
      {cities.map((c) => {
        const size = companies.filter(
          (x) => x.city === c.name && x.country === c.country,
        ).length;
        if (!size) return null;
        return (
          <button
            key={c.name}
            onClick={() => visit(c.name + ", " + c.country)}
            aria-label={c.name + ", " + size + " companies"}
          >
            <svg
              viewBox="0 0 120 56"
              aria-hidden="true"
              style={{ background: c.sky }}
            >
              <circle cx="81" cy="21" r="14" fill="#fff8d9" />
              <path
                d="M4 19h18m-11-4h6m80-5h17m-12 4h5"
                stroke="white"
                strokeWidth="2"
                opacity=".75"
                strokeLinecap="round"
              />
              <path
                d={c.path}
                stroke={c.ink}
                fill="none"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
            </svg>
            <strong>{c.name}</strong>
            <small>{size} companies</small>
          </button>
        );
      })}
    </div>
  );
}
