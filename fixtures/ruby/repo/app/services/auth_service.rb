require "billing_service"

class AuthService
  def self.verify(user)
    BillingService.charge
    true
  end
end
