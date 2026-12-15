-- Optional: make a pretend order to see the dashboard working,
-- then cancel or delete it from the dashboard.
select public.place_order('Test Customer', '@test.customer', 'Pasig City', 'This is a test order',
  '[{"slug":"cacao","qty":2},{"slug":"oats","qty":1}]'::jsonb);
