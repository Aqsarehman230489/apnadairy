# ApnaDairy mobile app

One Expo app for farmers, customers and riders. It uses **the same Supabase
project as the website** (`aquatwwnpvnmirkqnhlp`), so the app and the website
always show the same data. There is no separate app server and no second
database: the app reads tables through row level security and changes data
only through the database functions in `supabase/` (mainly
`53_mobile_app.sql`), the same rules the website follows.

```
MobileApp/
  frontend/     Expo root: app.json, package.json, eas.json, app/ routes, shared/ code
  Customer/frontend/   customer screens and services
  Farmer/frontend/     farmer screens and services
  Rider/frontend/      rider screens and services
```

Route files in `frontend/app/` re-export the screens. Imports use the aliases
`@shared/*`, `@customer/*`, `@farmer/*`, `@rider/*`.

## Settings

Only two public values (in `frontend/eas.json` for builds, `.env` for local runs):

```
EXPO_PUBLIC_SUPABASE_URL=https://aquatwwnpvnmirkqnhlp.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=<the public anon key>
```

Never put the secret (service role) key in the app.

## Run and build

```
cd MobileApp/frontend
npm install --legacy-peer-deps
npx expo start            # try it in Expo Go
npx tsc --noEmit          # type check
eas build -p android --profile preview   # APK
```

## How each role works

- **Sign-up and login**: one flow. The role (farmer, customer, rider) is saved
  in the account; the database makes the profile. Customers can buy at once;
  farmers and riders wait for the admin (Website → Approvals).
- **Farmer**: sends photo, identity card and farm details. Chooses a milk
  center in their city. The center tests the milk on the website; the farmer
  accepts or refuses the price offer in the app within 2 hours, and confirms
  each payment ("Yes, I got it" / "No, it did not arrive").
- **Customer**: marketplace (fresh milk with its AI test, and dairy products),
  cart, checkout (delivery or pickup, cash or bank transfer with a screenshot),
  live order tracking, delivery code, chat with the shop and rider, complaints.
- **Rider**: sends vehicle details and photos, goes online, offers a fare on
  new deliveries in their city (like InDrive). The shop picks one rider. The
  rider marks Picked up → Arrived → Delivered with the customer's 4-digit code.
  The location is shared with the shop and customer only during a delivery.

The ApnaDairy Assistant (AI) uses the website's `support-bot` edge function.

Monthly milk plans are not built yet (the screen says "coming soon"). The
wishlist is kept on the phone.
