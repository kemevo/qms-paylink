// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title PayLink
/// @notice Forwards a payment from payer to recipient and records which request it settles.
/// The contract never holds funds, has no owner, no fee and no upgrade path.
contract PayLink {
    /// @param ref Reference chosen by whoever created the payment request.
    /// @param token Zero address for the native coin, otherwise an ERC-20 token.
    event Paid(bytes32 indexed ref, address indexed payer, address indexed recipient, address token, uint256 amount);

    error ZeroRecipient();
    error ZeroAmount();
    error WrongValue();
    error TransferFailed();

    /// @notice Pay `amount` of the native coin to `recipient`. Send exactly `amount` as value.
    function pay(bytes32 ref, address payable recipient) external payable {
        if (recipient == address(0)) revert ZeroRecipient();
        if (msg.value == 0) revert ZeroAmount();
        emit Paid(ref, msg.sender, recipient, address(0), msg.value);
        (bool ok, ) = recipient.call{value: msg.value}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Pay `amount` of an ERC-20 `token` to `recipient`. The payer must approve this contract first.
    function payToken(bytes32 ref, address recipient, address token, uint256 amount) external {
        if (recipient == address(0)) revert ZeroRecipient();
        if (amount == 0) revert ZeroAmount();
        if (token.code.length == 0) revert TransferFailed();
        emit Paid(ref, msg.sender, recipient, token, amount);
        // Tokens that return nothing (USDT style) and tokens that return true are both accepted.
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(0x23b872dd, msg.sender, recipient, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }
}
