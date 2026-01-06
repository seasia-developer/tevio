/**
 * Wallet History Query Helper
 *
 * Builds Sequelize-compatible query parameters for fetching
 * wallet transaction history with filtering, sorting, and pagination.
 */

import moment from "moment";
import { Op } from "sequelize";

/**
 * Generate Wallet History Query Params
 *
 * @param {Object} params
 * @param {number|string} params.user_id          - Wallet owner ID (required)
 * @param {string|Date}   params.start_date       - Filter transactions from this date (inclusive)
 * @param {string|Date}   params.end_date         - Filter transactions until this date (inclusive)
 * @param {Array|string}  params.type             - Transaction type(s)
 * @param {Array|string}  params.status           - Transaction status(es)
 * @param {number}        params.limit            - Pagination limit
 * @param {number}        params.page             - Page number (1-based)
 * @param {string}        params.order_by         - Column to sort by
 * @param {string}        params.order             - Sort direction (ASC | DESC)
 *
 * @returns {Object} Sequelize query options
 */
export const getWalletHistoryParams = ({
  user_id,
  start_date,
  end_date,
  type,
  status,
  limit,
  page,
  order_by,
  order,
}) => {
  /**
   * Base WHERE clause
   * All wallet history records are scoped to the authenticated user
   */
  let where = { user_id };

  /**
   * Normalize date inputs
   * - start_date => beginning of day (UTC)
   * - end_date   => end of day (UTC)
   */
  if (start_date) start_date = moment(start_date).startOf("day").utc();
  if (end_date) end_date = moment(end_date).endOf("day").utc();

  /**
   * Date filtering logic
   *
   * Supported cases:
   * - Only start_date provided
   * - Only end_date provided
   * - Both provided (range query)
   */
  if (start_date && !end_date) {
    where.created_at = { [Op.gte]: start_date };
  } else if (end_date && !start_date) {
    where.created_at = { [Op.lte]: end_date };
  } else if (start_date && end_date) {
    where.created_at = {
      [Op.and]: {
        [Op.gte]: start_date,
        [Op.lte]: end_date,
      },
    };
  }

  /**
   * Filter by transaction type
   * Accepts single value or array
   */
  if (type) where.type = { [Op.in]: type };

  /**
   * Filter by transaction status
   * Accepts single value or array
   */
  if (status) where.status = { [Op.in]: status };

  /**
   * Pagination offset calculation
   * Page is expected to be 1-based
   */
  let offset;
  if (page) offset = (page - 1) * limit;

  /**
   * Final Sequelize query parameters
   */
  return {
    where,
    order: [[order_by, order]],
    limit,
    offset,
  };
};
