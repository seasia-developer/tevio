/**
 * Wallet Service Layer
 *
 * Responsible for:
 * - Wallet persistence and balance updates
 * - Wallet history management
 * - Withdrawal settings CRUD
 * - Wallet-related reporting queries
 *
 * NOTE:
 * - Mixes Sequelize model operations with raw SQL where performance or
 *   complex joins are required.
 */

import db from "../../models/index.js";
const { sequelize, Wallet, WithdrawalSetting, WalletHistory } = db;

/**
 * Find User Wallet
 *
 * Uses raw SQL to fetch wallet details.
 * This avoids pulling unnecessary columns or relations.
 *
 * @param {Object} where - Query parameters (expects user_id)
 * @param {Object} transaction - Optional Sequelize transaction
 * @returns {Object|null} Wallet record or null
 */
export const findUserWallet = async (where, transaction) => {
  const result = await sequelize.query(
    `
    SELECT
      w.id,
      w.balance,
      w.cash_in_hand,
      w.total_earnings
    FROM wallets w
    WHERE w.user_id = :user_id
    LIMIT 1;
    `,
    {
      type: sequelize.QueryTypes.SELECT,
      replacements: where,
      transaction,
    }
  );

  return result?.[0] || null;
};

/**
 * Create Wallet
 *
 * Invoked lazily when a user accesses wallet features for the first time.
 *
 * @param {Object} data - Wallet payload
 * @param {Object} transaction - Optional Sequelize transaction
 */
export const createWallet = async (data, transaction) => await Wallet.create(data, { transaction });

/**
 * Update Wallet
 *
 * Typically used for:
 * - Balance updates
 * - Earnings aggregation
 *
 * @param {Object} data - Fields to update
 * @param {Object} where - Update conditions
 * @param {Object} transaction - Optional Sequelize transaction
 */
export const updateWallet = async (data, where, transaction) => await Wallet.update(data, { where }, transaction);

/**
 * Find Wallet Payments (Courier Earnings)
 *
 * Fetches completed orders associated with the courier
 * and derives earning-related data.
 *
 * IMPORTANT:
 * - Uses raw SQL due to heavy joins and JSON processing
 * - Status '7' represents completed orders
 *
 * @param {Object} where - Query parameters (expects user_id)
 * @returns {Array} List of wallet payment records
 */
export const findWalletPayments = async (where, attributes) =>
  await sequelize.query(
    `
    SELECT
      o.id,
      o.display_id,
      o.type,
      cat.created_at AS accepted_at,
      CASE
        WHEN pm.id IS NOT NULL
        THEN 'Online'
        ELSE 'Cash'
      END AS payment_method,
      JSONB_BUILD_OBJECT(
          'net_amount', COALESCE((o.billing_details->'delivery_charges'->>'net_amount')::float, 0),
          'tip', COALESCE((o.billing_details->>'tip')::float, 0),
          'bonus', 0
        ) AS earning_info,
      JSONB_BUILD_OBJECT(
        'id', u.id,
        'first_name', u.first_name,
        'last_name', u.last_name,
        'country_iso', u.country_iso,
        'country_code', u.country_prefix,
        'phone', u.phone
      ) AS customer_info,
      cu.status AS courier_status,
      COALESCE(ou.actual_time, ou.estimated_time) AS complete_by
    FROM new_orders o
    LEFT JOIN restaurants r ON r.id = o.restaurant_id
    LEFT JOIN delivery_order_details dod ON dod.order_id = o.id
    LEFT JOIN dinein_order_details did ON did.order_id = o.id
    LEFT JOIN group_order_details god ON god.order_id = o.id
    LEFT JOIN user_addresses ua ON ua.id = 
      CASE
        WHEN (o.type = 'food' OR o.type = 'grocery') THEN dod.address_id
        WHEN o.type = 'group-order' THEN god.address_id
      END
    LEFT JOIN dropit_requests dr ON dr.order_id = o.id
    LEFT JOIN pickup_drop_details ppi ON dr.sender_pickup_drop_id = ppi.id
    LEFT JOIN pickup_drop_details dpi ON dr.receiver_pickup_drop_id = dpi.id
    JOIN users u ON u.id = o.user_id
    LEFT JOIN payment_methods pm ON pm.id = o.payment_method_id
    LEFT JOIN order_updates ou 
      ON ou.order_id = o.id 
      AND o.courier_id = :user_id 
      AND ou.status = :order_status
    LEFT JOIN LATERAL (
      SELECT cu.status
      FROM courier_updates cu
      WHERE cu.order_id = o.id
        AND cu.courier_id = o.courier_id
      ORDER BY cu.created_at DESC
      LIMIT 1
    ) cu ON TRUE
    LEFT JOIN courier_updates cat 
      ON cat.order_id = o.id 
      AND cat.status = '1'
    WHERE o.courier_id = :user_id 
      AND o.status = :order_status
    ORDER BY o.created_at ASC;
    `,
    {
      type: sequelize.QueryTypes.SELECT,
      replacements: { ...where, order_status: "7" },
    }
  );

/**
 * Find Withdrawal Settings
 *
 * @param {Object} where - Query conditions
 * @param {Array} attributes - Optional attribute selection
 * @returns {Object|null}
 */
export const findWithdrawalSetting = async (where, attributes) =>
  await WithdrawalSetting.findOne({ where, attributes });

/**
 * Update Withdrawal Settings
 *
 * @param {Object} data - Fields to update
 * @param {Object} where - Update conditions
 */
export const updateWithdrawalSetting = async (data, where) => await WithdrawalSetting.update(data, { where });

/**
 * Create Withdrawal Settings
 *
 * @param {Object} data - Withdrawal configuration
 */
export const createWithdrawalSetting = async (data) => await WithdrawalSetting.create(data);

/**
 * Find Wallet History
 *
 * Used for transaction listing with filters, sorting, and pagination.
 *
 * @param {Object} params - Sequelize query parameters
 */
export const findWalletHistory = async ({ where, order, limit, offset }) =>
  await WalletHistory.findAll({ where, order, limit, offset });

/**
 * Create Wallet History Entry
 *
 * Used for:
 * - Deposits
 * - Withdrawals
 * - System adjustments
 *
 * @param {Object} data - Wallet history payload
 * @param {Object} transaction - Optional Sequelize transaction
 */
export const createWalletHistory = async (data, transaction) => await WalletHistory.create(data, { transaction });

/**
 * Update Wallet History
 *
 * Commonly used for:
 * - Status transitions (pending → success / failed)
 * - Metadata updates (payment reference, device info)
 *
 * @param {Object} data - Fields to update
 * @param {Object} where - Update conditions
 */
export const updateWalletHistory = async (data, where) => await WalletHistory.update(data, { where });
