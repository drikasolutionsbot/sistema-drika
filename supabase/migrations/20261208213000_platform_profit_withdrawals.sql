-- Platform owner profit withdrawals (zero platform fee, atomic profit deduction)

CREATE TABLE IF NOT EXISTS public.platform_withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  fee_cents bigint NOT NULL DEFAULT 0,
  net_amount_cents bigint NOT NULL CHECK (net_amount_cents > 0),
  pix_key text NOT NULL,
  pix_key_type text NOT NULL DEFAULT 'aleatoria',
  provider text NOT NULL DEFAULT 'misticpay',
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'completed', 'failed')),
  payment_id text,
  description text DEFAULT 'Saque de lucro da plataforma (Taxa Zero)',
  recipient_name text,
  recipient_document text,
  recipient_bank text,
  recipient_ispb text,
  end_to_end_id text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_platform_withdrawals_created_at
  ON public.platform_withdrawals (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_platform_withdrawals_payment_id
  ON public.platform_withdrawals (payment_id);

ALTER TABLE public.platform_withdrawals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Super admins can view platform withdrawals" ON public.platform_withdrawals;
CREATE POLICY "Super admins can view platform withdrawals"
  ON public.platform_withdrawals FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.user_roles
      WHERE user_id = auth.uid()
        AND role = 'super_admin'
    )
  );

CREATE OR REPLACE FUNCTION public.reserve_platform_withdrawal(
  _admin_user_id uuid,
  _amount_cents bigint,
  _pix_key text,
  _pix_key_type text DEFAULT 'aleatoria',
  _description text DEFAULT 'Saque de lucro da plataforma (Taxa Zero)'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _clean_key text := trim(COALESCE(_pix_key, ''));
  _total_fees_cents bigint := 0;
  _completed_client_withdrawals bigint := 0;
  _gateway_cost_cents bigint := 0;
  _gross_profit_cents bigint := 0;
  _owner_reserved_cents bigint := 0;
  _available_profit_cents bigint := 0;
  _new_id uuid;
BEGIN
  IF _amount_cents IS NULL OR _amount_cents < 100 THEN
    RETURN jsonb_build_object('success', false, 'error', 'O valor mínimo para saque é R$ 1,00.');
  END IF;

  IF length(_clean_key) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Chave PIX obrigatória.');
  END IF;

  IF _clean_key ~* '^000201' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Código PIX Copia e Cola não é permitido. Informe sua chave PIX.');
  END IF;

  -- Serialize platform profit withdrawals to prevent double-spend race conditions
  PERFORM pg_advisory_xact_lock(88421001);

  SELECT
    COALESCE(SUM(fee_cents), 0),
    COALESCE(COUNT(*) FILTER (WHERE type = 'withdrawal'), 0)
  INTO _total_fees_cents, _completed_client_withdrawals
  FROM public.wallet_transactions
  WHERE status = 'completed';

  _gateway_cost_cents := _completed_client_withdrawals * 50;
  _gross_profit_cents := GREATEST(0, _total_fees_cents - _gateway_cost_cents);

  SELECT COALESCE(SUM(amount_cents), 0)
  INTO _owner_reserved_cents
  FROM public.platform_withdrawals
  WHERE status IN ('processing', 'completed');

  _available_profit_cents := GREATEST(0, _gross_profit_cents - _owner_reserved_cents);

  IF _amount_cents > _available_profit_cents THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Valor solicitado excede o lucro líquido disponível para saque.',
      'available_profit_cents', _available_profit_cents
    );
  END IF;

  INSERT INTO public.platform_withdrawals (
    admin_user_id,
    amount_cents,
    fee_cents,
    net_amount_cents,
    pix_key,
    pix_key_type,
    provider,
    status,
    description
  ) VALUES (
    _admin_user_id,
    _amount_cents,
    0,
    _amount_cents,
    _clean_key,
    COALESCE(NULLIF(trim(_pix_key_type), ''), 'aleatoria'),
    'misticpay',
    'processing',
    COALESCE(NULLIF(trim(_description), ''), 'Saque de lucro da plataforma (Taxa Zero)')
  )
  RETURNING id INTO _new_id;

  RETURN jsonb_build_object(
    'success', true,
    'id', _new_id,
    'amount_cents', _amount_cents,
    'fee_cents', 0,
    'net_amount_cents', _amount_cents,
    'gross_profit_cents', _gross_profit_cents,
    'owner_reserved_after_cents', _owner_reserved_cents + _amount_cents,
    'available_profit_after_cents', GREATEST(0, _available_profit_cents - _amount_cents)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_platform_withdrawal(uuid, bigint, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_platform_withdrawal(uuid, bigint, text, text, text) TO service_role;
