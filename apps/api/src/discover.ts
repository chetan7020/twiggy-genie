import type { Pool, PoolClient } from "pg";
import { results, search, type Profile } from "@twiggy/shared";
import type { z } from "zod";
// Mean of the 20 supplied restaurant coordinates per city, used for estimates only.
const centre = {
  Pune: [18.51159, 73.87447],
  Bengaluru: [12.96801, 77.5871],
  Mumbai: [19.05897, 72.87822],
  Delhi: [28.62248, 77.21457],
  Chennai: [13.06893, 80.27467],
  Hyderabad: [17.38923, 78.48036],
};
export async function discover(
  db: Pool | PoolClient,
  profile: Profile,
  filters: z.infer<typeof search>,
  restaurantId?: string,
) {
  const [lat, lng] = centre[profile.city];
  const kinds =
    profile.diet === "nonveg"
      ? ["veg", "egg", "nonveg"]
      : profile.diet === "eggetarian"
        ? ["veg", "egg"]
        : ["veg"];
  const params = [
    profile.city,
    profile.allergens,
    filters.veg ? ["veg"] : kinds,
    profile.diet === "jain",
    profile.budget * 100,
    filters.priceBelowRupees ? filters.priceBelowRupees * 100 : null,
    filters.minRating,
    filters.minSpice,
    filters.query,
    filters.cuisine,
    restaurantId ?? null,
    profile.lat ?? lat,
    profile.lng ?? lng,
    filters.maxEtaMinutes ?? null,
    filters.limit + 1,
    filters.offset,
  ];
  // One matching dish has to satisfy every constraint. No raw descriptions cross the boundary.
  const { rows } = await db.query(
    `with eligible as (
 select r.id "restaurantId",r.name restaurant,r.cuisine,r.rating,d.id "dishId",d.name dish,
 d.price_paise/100.0::float8 price,d.spice_level spice,d.veg_type "vegType",d.allergens,
 d.prep_minutes + ceil(6371*acos(least(1,greatest(-1,
 sin(radians(r.lat))*sin(radians($12))+cos(radians(r.lat))*cos(radians($12))*cos(radians(r.lng-$13))
 )))*60/25)::int eta
 from restaurants r join dishes d on r.id=d.restaurant_id
 where r.city=$1 and r.is_open and not (d.allergens && $2::text[])
 and d.veg_type::text=any($3::text[]) and (not $4::boolean or d.jain_friendly)
 and d.price_paise<=$5 and ($6::int is null or d.price_paise<$6)
 and r.rating>=$7 and d.spice_level>=$8
 and strpos(lower(concat_ws(' ',r.name,d.name,r.cuisine)),lower($9))>0
 and ($10='' or lower(r.cuisine)=lower($10))
 and ($11::text is null or r.id=$11))
 select * from eligible where ($14::int is null or eta<=$14)
 order by rating desc,eta,price,"dishId" limit $15 offset $16`,
    params,
  );
  return results.parse({
    estimatedLocation: profile.lat === null,
    items: rows.slice(0, filters.limit),
    nextOffset:
      rows.length > filters.limit ? filters.offset + filters.limit : null,
  });
}
