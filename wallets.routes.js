import { Router } from "express";
import {
  addMoneyToWallet,
  cancelPayment,
  getTransactions,
  getWalletDetails,
  getWalletPayments,
  getWithdrawalSettings,
  setWithdrawalSettings,
  verifyPayment,
} from "./wallets.controller.js";
import { asyncHandler } from "../../utils/utils.js";
import { auth } from "../../middlewares/auth.js";
const walletRouter = Router();

walletRouter.get("/", asyncHandler(auth), asyncHandler(getWalletDetails));

walletRouter.get("/payments", asyncHandler(auth), asyncHandler(getWalletPayments));

walletRouter.post("/transactions", asyncHandler(auth), asyncHandler(getTransactions));

walletRouter.post("/withdrawals/settings", asyncHandler(auth), asyncHandler(setWithdrawalSettings));

walletRouter.get("/withdrawals/settings", asyncHandler(auth), asyncHandler(getWithdrawalSettings));

walletRouter.post("/add-money", asyncHandler(auth), asyncHandler(addMoneyToWallet));

walletRouter.get("/verify-payment", asyncHandler(verifyPayment));

walletRouter.get("/cancel-payment", asyncHandler(cancelPayment));

export default walletRouter;
