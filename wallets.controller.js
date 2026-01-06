/**
 * Wallet Controller
 *
 * Handles wallet lifecycle operations:
 * - Wallet creation & retrieval
 * - Wallet transactions & history
 * - Withdrawal settings
 * - Adding money via Paystack
 * - Payment verification & cancellation
 *
 * NOTE:
 * - Wallet is lazily created (on first access)
 * - Paystack is used as the payment gateway
 * - Wallet history is the source of truth for transaction states
 */

import axios from "axios";
import HttpStatus from "../../constants/http_status.js";
import { errorHandler, successHandler } from "../../utils/responseHandler.js";
import messages from "../../constants/responses.js";

import {
  createWallet,
  createWalletHistory,
  createWithdrawalSetting,
  findUserWallet,
  findWalletHistory,
  findWalletPayments,
  findWithdrawalSetting,
  updateWallet,
  updateWalletHistory,
  updateWithdrawalSetting,
} from "./wallets.service.js";

import { taxes, withdrawalFee } from "../../constants/constantVariables.js";
import { findUser } from "../orders/orders.service.js";
import { getWalletHistoryParams } from "./wallets.helper.js";

const responses = messages["en"];

/**
 * Fetch Wallet Details
 *
 * - Ensures wallet exists for the user
 * - Attaches static withdrawal fee configurations
 */
export const getWalletDetails = async (req, res) => {
  const { user_id } = req.user;

  // Fetch wallet or create one if it does not exist
  let walletDetails = await findUserWallet({ user_id });
  if (!walletDetails) {
    await createWallet({ user_id });
    walletDetails = await findUserWallet({ user_id });
  }

  /**
   * Static withdrawal fee configurations
   * NOTE:
   * - These are not persisted in DB
   * - Meant for frontend display & calculations
   */
  walletDetails.withdrawal_fees = [
    {
      id: null,
      withdrawal_type: withdrawalFee.WITHDRAWAL_TYPE_AUTO,
      payment_interval: withdrawalFee.PAYMENT_INTERVAL_DAILY,
      fee_type: withdrawalFee.FEE_TYPE_PERCENTAGE,
      fee_amount: withdrawalFee.FEE_AMOUNT,
    },
    {
      id: null,
      withdrawal_type: withdrawalFee.WITHDRAWAL_TYPE_AUTO,
      payment_interval: withdrawalFee.PAYMENT_INTERVAL_WEEKLY,
      fee_type: withdrawalFee.FEE_TYPE_PERCENTAGE,
      fee_amount: withdrawalFee.FEE_AMOUNT,
    },
    {
      id: null,
      withdrawal_type: withdrawalFee.WITHDRAWAL_TYPE_AUTO,
      payment_interval: withdrawalFee.PAYMENT_INTERVAL_MONTHLY,
      fee_type: withdrawalFee.FEE_TYPE_PERCENTAGE,
      fee_amount: withdrawalFee.FEE_AMOUNT,
    },
    {
      id: null,
      withdrawal_type: withdrawalFee.WITHDRAWAL_TYPE_MANUAL,
      payment_interval: null,
      fee_type: withdrawalFee.FEE_TYPE_FIXED,
      fee_amount: withdrawalFee.FEE_AMOUNT,
    },
  ];

  successHandler(res, HttpStatus.OK, responses.WALLET_DETAILS_FETCHED, walletDetails);
};

/**
 * Fetch Wallet Payments
 *
 * - Returns earnings derived from completed orders
 * - Applies commission calculation
 * - Normalizes earning breakdown for frontend
 */
export const getWalletPayments = async (req, res) => {
  const { user_id } = req.user;

  let payments = await findWalletPayments({ user_id });

  payments = payments.map((payment) => {
    const commission = taxes.COMMISSION(payment.earning_info.net_amount);
    const earning = payment.earning_info.net_amount - commission;
    const bonus = payment.earning_info.bonus;
    const tip = payment.earning_info.tip;

    return {
      ...payment,
      earning_info: {
        gross_total: payment.earning_info.net_amount,
        earning,
        commission,
        bonus,
        tip,
        total: earning + bonus + tip,
      },
    };
  });

  successHandler(res, HttpStatus.OK, responses.ORDERS_FETCHED, payments);
};

/**
 * Set or Update Withdrawal Settings
 *
 * Supports:
 * - Automatic withdrawals (daily / weekly / monthly)
 * - Manual withdrawals
 *
 * Partial updates are allowed
 */
export const setWithdrawalSettings = async (req, res) => {
  const { user_id } = req.user;
  const { withdrawal_type, payment_interval, start_date, withdrawal_amount } = req.body;

  const data = { user_id, withdrawal_type, payment_interval, start_date, withdrawal_amount };

  const withdrawalSetting = await findWithdrawalSetting({ user_id });

  if (withdrawalSetting) {
    /**
     * Only update fields that are explicitly provided
     * Prevents overwriting existing values with null/undefined
     */
    let dataToBeUpdated = {};

    for (let [key, value] of Object.entries(data)) {
      if (value) dataToBeUpdated[key] = value;
    }

    await updateWithdrawalSetting(dataToBeUpdated, { user_id });
  } else {
    await createWithdrawalSetting(data);
  }

  successHandler(res, HttpStatus.OK, responses.WITHDRAWAL_SETTING_UPDATED);
};

/**
 * Get Withdrawal Settings
 *
 * - Returns default withdrawal type if not configured
 */
export const getWithdrawalSettings = async (req, res) => {
  const { user_id } = req.user;

  let setting = await findWithdrawalSetting({ user_id });
  if (!setting) setting = { withdrawal_type: withdrawalFee.WITHDRAWAL_TYPE_NONE };

  successHandler(res, HttpStatus.OK, responses.WITHDRAWAL_SETTING_FETCHED, setting);
};

/**
 * Get Wallet Transactions
 *
 * Supports:
 * - Date range filtering
 * - Type & status filtering
 * - Pagination
 * - Sorting
 */
export const getTransactions = async (req, res) => {
  const { user_id } = req.user;
  let { start_date, end_date, type, status, order_by = "created_at", order = "DESC", limit, page } = req.body;

  const serviceParams = getWalletHistoryParams({
    user_id,
    start_date,
    end_date,
    order_by,
    order,
    status,
    type,
    limit,
    page,
  });

  const transactions = await findWalletHistory(serviceParams);

  if (!transactions || !transactions.length)
    return successHandler(res, HttpStatus.NO_CONTENT, responses.NO_TRANSACTIONS);

  successHandler(res, HttpStatus.OK, responses.TRANSACTIONS_FETCHED, transactions);
};

/**
 * Add Money to Wallet
 *
 * - Initializes Paystack transaction
 * - Creates pending wallet history entry
 * - Returns authorization URL to frontend
 */
export const addMoneyToWallet = async (req, res) => {
  const { user_id } = req.user;
  const { channel, amount } = req.body;

  // Cash payments are not supported
  if (!req.headers?.location)
    if (channel == "cash") return errorHandler(res, HttpStatus.BAD_REQUEST, responses.CASH_NOT_SUPPORTED);

  const user = await findUser({ id: user_id }, ["email"]);
  const wallet = await findUserWallet({ user_id });

  const [latitude, longitude] = req.headers?.location?.split(",");

  /**
   * Create pending wallet transaction
   * status: 0 => pending
   */
  const walletHistory = await createWalletHistory({
    user_id,
    wallet_id: wallet.id,
    type: "1",
    source: "paystack",
    status: "0",
    amount,
  });

  /**
   * Metadata passed to Paystack
   * Used later during verification
   */
  const metadata = {
    user_id,
    amount,
    wallet_history_id: walletHistory.id,
    cancel_action: `https://dev-order.tevioapp.com/wallets/cancel-payment?wallet_history_id=${walletHistory.id}`,
  };

  const payload = {
    email: user.email,
    amount: Math.round(amount * 100), // Paystack requires lowest currency unit
    currency: "GHS",
    metadata,
    channels: [channel],
    callback_url: `https://dev-order.tevioapp.com/wallets/verify-payment`,
    cancel_action: `https://dev-order.tevioapp.com/wallets/cancel-payment?wallet_history_id=${walletHistory.id}`,
  };

  const paystackResponse = await axios.post(`${process.env.PAYSTACK_BASE_URL}/transaction/initialize`, payload, {
    headers: {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
      "Content-Type": "application/json",
    },
  });

  const data = paystackResponse.data.data;

  /**
   * Store initiation metadata for audit & analytics
   */
  await updateWalletHistory(
    {
      meta: {
        initiated_at: new Date().toISOString(),
        location: { latitude, longitude },
        device_info: req.headers?.device_info,
        device_type: req.headers?.device_type,
      },
      reference: data.reference,
    },
    { id: walletHistory.id }
  );

  successHandler(res, HttpStatus.OK, responses.LINK_GENERATED, data.authorization_url);
};

/**
 * Verify Paystack Payment
 *
 * - Confirms transaction status
 * - Credits wallet on success
 * - Updates wallet history accordingly
 */
export const verifyPayment = async (req, res) => {
  const { reference } = req.query;
  if (!reference) return res.redirect("/payments/failure");

  try {
    const response = await axios.get(`${process.env.PAYSTACK_BASE_URL}/transaction/verify/${reference}`, {
      headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` },
    });

    const data = response.data.data;
    const darkMode = data.metadata?.dark_mode === "true";

    if (data.status === "success") {
      const wallet = await findUserWallet({ user_id: data.metadata.user_id });

      await updateWallet(
        { balance: +(wallet.balance || 0) + +data.metadata.amount },
        { user_id: data.metadata.user_id }
      );

      await updateWalletHistory({ status: "1" }, { id: data.metadata.wallet_history_id });

      return res.redirect(`/payments/success?order_id=${data.metadata?.order_id || ""}&dark_mode=${darkMode}`);
    } else {
      await updateWalletHistory({ status: "2" }, { id: data.metadata.wallet_history_id });
      return res.redirect(`/payments/failure?dark_mode=${darkMode}`);
    }
  } catch (err) {
    console.error("Callback verify error:", err.message);
    return res.redirect("/payments/failure");
  }
};

/**
 * Cancel Payment
 *
 * - Marks wallet transaction as failed
 */
export const cancelPayment = async (req, res) => {
  const { wallet_history_id } = req.query;

  await updateWalletHistory({ status: "2" }, { id: wallet_history_id });

  return res.redirect(`/payments/failure?dark_mode=true`);
};
