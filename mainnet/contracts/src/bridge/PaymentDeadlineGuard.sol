// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.27;

/// @notice Fail a Portaldot utility.batchAll payment at or after its supplied deadline.
/// @dev First call this guard with zero value, then send POT directly to the payee.
///      Input is abi.encodePacked(uint32(expiresAt), bytes28(invoiceRef)), no selector.
///      The deadline is Unix seconds, big-endian. The reference is opaque to the guard.
///      The app must authenticate the invoice and match its deadline, reference, recipient
///      and amount to the signed batch. This contract cannot prevent duplicate payments.
contract PaymentDeadlineGuard {
    // Combine the value and input checks into one revert path to minimize the code deposit.
    fallback() external payable {
        assembly ("memory-safe") {
            let expiresAt := shr(224, calldataload(0))
            if or(or(callvalue(), xor(calldatasize(), 32)), iszero(lt(timestamp(), expiresAt))) {
                revert(0, 0)
            }
        }
    }
}
